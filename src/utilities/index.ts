// 'ℹ️|⚠️|❌|1️⃣|2️⃣|3️⃣|4️⃣|5️⃣|6️⃣|7️⃣|8️⃣|✅|▶️' icon search regex.

// ── External Dependencies & Registrations
import { createInterface } from 'node:readline/promises';
import { promises as fs } from 'node:fs';
import type { PackageJson } from 'type-fest';
import path from 'node:path';
import { promisify } from 'node:util';
import { safeParse } from 'valibot';
import type TypeScript from 'typescript';
import type { Dirent, ObjectEncodingOptions, Stats } from 'node:fs';
import { execFile, spawn } from 'node:child_process';

// ── DPUse Framework
import type { ConnectorActionName, ConnectorConfig, ModuleConfig, PresenterActionName, PresenterConfig, ToolConfig } from '@dpuse/dpuse-shared';
import {
    connectorConfigSchema,
    determineConnectorUsageId,
    extractExtensionFromPath,
    hasMimeTypeForExtension,
    lookupMimeTypeForExtension,
    presenterConfigSchema,
    toolConfigSchema
} from '@dpuse/dpuse-shared';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ModuleTypeConfig {
    idPrefix: string;
    typeId: 'app' | 'api' | 'connector' | 'context' | 'cookbook' | 'development' | 'engine' | 'eslint' | 'github' | 'kb' | 'presenter' | 'resources' | 'shared' | 'tool';
    publishedTo: 'app' | 'api' | 'dpuse' | 'github' | 'kb' | 'npm' | 'sampleData';
    uploadGroupName: 'connectors' | 'contexts' | 'cookbooks' | 'engine' | 'presenters' | 'tools' | undefined;
}

interface OperationConfig {
    id?: string;
    version?: string;
    actionNames?: string[] | undefined;
    usageId?: string | null;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── Development-Only Packages ─ Other projects install these only as dev dependencies, so none of their own
// dependencies ever reach a release.
export const DEVELOPMENT_ONLY_PACKAGE_NAMES = new Set(['@dpuse/dpuse-development', '@dpuse/eslint-config-dpuse']);

// ── Coverage Badge ─ Quality & Security writes this file each time it measures coverage, and the README's opening
// badge reads it from the repository. Not under a 'coverage' folder, which '.gitignore' leaves out.
export const COVERAGE_BADGE_PATH = 'code-health-reports/vitest/badge.json';

// ── Fallow ─ Quality & Security writes these each time it runs, and the README's opening badge reads the badge file
// from the repository.
export const FALLOW_DIRECTORY = 'code-health-reports/fallow';
export const FALLOW_BADGE_PATH = `${FALLOW_DIRECTORY}/badge.json`;
export const FALLOW_REPORT_PATH = `${FALLOW_DIRECTORY}/index.md`;

// ── Proprietary Licence ─ The value npm gives for a package that grants no one the right to use it. Not 'Unlicense',
// which gives a work to the public domain.
export const PROPRIETARY_LICENSE = 'UNLICENSED';

// ── README Markers
export const CONTRIBUTING_LICENSE_END_MARKER = '<!-- CONTRIBUTING_LICENSE_END -->';
export const CONTRIBUTING_LICENSE_START_MARKER = '<!-- CONTRIBUTING_LICENSE_START -->';
export const QUALITY_SECURITY_END_MARKER = '<!-- QUALITY_SECURITY_END -->';
export const QUALITY_SECURITY_START_MARKER = '<!-- QUALITY_SECURITY_START -->';

// Node stops a command once its output passes 1 MB unless told otherwise, and a Wrangler upload of many files writes
// more.
const EXEC_OUTPUT_LIMIT = 64 * 1024 * 1024;

// ── Rust ─ A project has Rust code when it has this workspace file. Its templates and checks then include Rust.
export const RUST_WORKSPACE_PATH = 'rust/Cargo.toml';

const MODULE_TYPE_CONFIGS: ModuleTypeConfig[] = [
    { idPrefix: 'dpuse-app', typeId: 'app', publishedTo: 'app', uploadGroupName: undefined },
    { idPrefix: 'dpuse-api', typeId: 'api', publishedTo: 'api', uploadGroupName: undefined },
    { idPrefix: 'dpuse-connector', typeId: 'connector', publishedTo: 'dpuse', uploadGroupName: 'connectors' },
    { idPrefix: 'dpuse-context', typeId: 'context', publishedTo: 'dpuse', uploadGroupName: 'contexts' },
    { idPrefix: 'dpuse-development', typeId: 'development', publishedTo: 'npm', uploadGroupName: undefined },
    { idPrefix: 'dpuse-engine', typeId: 'engine', publishedTo: 'dpuse', uploadGroupName: 'engine' },
    { idPrefix: 'dpuse-kb', typeId: 'kb', publishedTo: 'kb', uploadGroupName: undefined },
    { idPrefix: 'dpuse-presenter', typeId: 'presenter', publishedTo: 'dpuse', uploadGroupName: 'presenters' },
    { idPrefix: 'dpuse-cookbook', typeId: 'cookbook', publishedTo: 'dpuse', uploadGroupName: 'cookbooks' },
    // What every parser shares. It is loaded once at run time, as a tool is, and installed from npm by the Rust parser
    // tools.
    { idPrefix: 'dpuse-reader-shared', typeId: 'tool', publishedTo: 'npm', uploadGroupName: 'tools' },
    { idPrefix: 'dpuse-resources', typeId: 'resources', publishedTo: 'sampleData', uploadGroupName: undefined },
    { idPrefix: 'dpuse-shared', typeId: 'shared', publishedTo: 'npm', uploadGroupName: undefined },
    { idPrefix: 'dpuse-tool', typeId: 'tool', publishedTo: 'dpuse', uploadGroupName: 'tools' },
    { idPrefix: 'eslint-config-dpuse', typeId: 'eslint', publishedTo: 'npm', uploadGroupName: undefined },
    { idPrefix: 'github', typeId: 'github', publishedTo: 'github', uploadGroupName: undefined } // The organisation profile repository ('dpuse/.github').
];

// ── Terminal ─ Colour codes start with the escape character.
const ESCAPE = '\u{1B}';

// ── Initialisation ───────────────────────────────────────────────────────────────────────────────────────────────────

const asyncExecFile = promisify(execFile);

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── Directory

export async function clearDirectory(label: string | undefined, directoryPath: string): Promise<void> {
    if (label !== undefined) logStepHeader(`${label} - clear(${directoryPath})`);
    let entries: Dirent[];

    // Get top level entries in directory.
    try {
        entries = await fs.readdir(directoryPath, { withFileTypes: true });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; // Treat missing directory as already clear.
        throw error;
    }

    // Remove everything in parallel; Node schedules deletions through libuv’s thread pool (default concurrency 4).
    await Promise.all(
        entries.map(async (entry) => {
            const fullPath = path.join(directoryPath, entry.name);
            try {
                await fs.rm(fullPath, { recursive: true, force: true });
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; // Tolerate entries that disappear mid-run.
            }
        })
    );
}

export function getDirectoryEntries(path: string): Promise<string[]>;
export function getDirectoryEntries(path: string, options: ObjectEncodingOptions): Promise<Dirent[]>;
export async function getDirectoryEntries(path: string, options?: ObjectEncodingOptions): Promise<string[] | Dirent[]> {
    return fs.readdir(path, options);
}

// ── Command

export async function execCommand(label: string | undefined, command_: string, arguments_: string[]): Promise<void> {
    if (label !== undefined) logStepHeader(`${label} - exec(${command_} ${arguments_.join(' ')})`);
    const { stdout, stderr } = await asyncExecFile(command_, arguments_, { maxBuffer: EXEC_OUTPUT_LIMIT });
    if (stdout.trim()) console.log(stdout.trim());
    if (stderr.trim()) console.error(stderr.trim());
}

// Resolves with what the command wrote to standard error, for commands such as 'cargo update' that report there.
export async function execCommandForErrorOutput(label: string, command: string, arguments_: string[]): Promise<string> {
    logStepHeader(`${label} - exec(${command} ${arguments_.join(' ')})`);
    const { stderr } = await asyncExecFile(command, arguments_, { maxBuffer: EXEC_OUTPUT_LIMIT });
    return stderr;
}

// Asks a yes or no question in the terminal. Only 'y' or 'yes' is a yes, so pressing Enter changes nothing.
export async function isConfirmedInTerminal(question: string): Promise<boolean> {
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
        const answer = await terminal.question(`${question} (y/N) `);
        return /^y(?:es)?$/iu.test(answer.trim());
    } finally {
        terminal.close();
    }
}

export async function spawnCommand(label: string, command: string, arguments_: string[], isErrorIgnored = false, isShellUsed = false): Promise<void> {
    logStepHeader(`${label} - spawn(${command} ${arguments_.join(' ')})`);
    return new Promise((resolve, reject) => {
        const child = spawn(command, arguments_, { shell: isShellUsed, stdio: 'inherit' });
        child.on('error', reject); // The command could not be started at all.
        child.on('close', (code) => {
            if (code === 0 || isErrorIgnored) {
                resolve();
            } else {
                reject(new Error(`${command} exited with code ${String(code ?? 'unknown')}`));
            }
        });
    });
}

// Resolves with the command's standard output whatever its exit code, for commands such as 'npm audit' that exit with an
// error whenever they report a finding, leaving the caller to judge the output.
export async function spawnCommandForOutput(label: string, command: string, arguments_: string[]): Promise<string> {
    logStepHeader(`${label} - spawn(${command} ${arguments_.join(' ')})`);
    return new Promise((resolve, reject) => {
        const child = spawn(command, arguments_, { shell: false, stdio: ['inherit', 'pipe', 'inherit'] });
        let output = '';
        child.stdout.on('data', (chunk) => {
            output += String(chunk);
        });
        child.on('error', reject); // The command could not be started at all.
        child.on('close', () => {
            resolve(output);
        });
    });
}

export async function spawnCommandToFile(label: string, command: string, arguments_: string[], outputPath: string, isErrorIgnored = false): Promise<void> {
    logStepHeader(`${label} - spawn(${command} ${arguments_.join(' ')}) > ${outputPath}`);
    return new Promise((resolve, reject) => {
        const child = spawn(command, arguments_, { shell: false, stdio: ['inherit', 'pipe', 'inherit'] });
        let output = '';
        child.stdout.on('data', (chunk) => {
            output += String(chunk);
        });
        child.on('error', reject); // The command could not be started at all.
        child.on('close', (code) => {
            if (code === 0 || isErrorIgnored) {
                void (async () => {
                    try {
                        await fs.mkdir(path.dirname(outputPath), { recursive: true });
                        await fs.writeFile(outputPath, output, 'utf-8');
                        resolve();
                    } catch (error) {
                        reject(error instanceof Error ? error : new Error(String(error)));
                    }
                })();
            } else {
                reject(new Error(`${command} exited with code ${String(code ?? 'unknown')}`));
            }
        });
    });
}

// ── File

// A README badge that shields.io draws from a JSON file committed to the repository, so it shows the latest pushed
// figure.
export function formatEndpointBadge(owner: string, repository: string, label: string, badgePath: string): string {
    const badgeSourceURL = encodeURIComponent(`https://raw.githubusercontent.com/${owner}/${repository}/main/${badgePath}`);
    return `![${label}](https://img.shields.io/endpoint?url=${badgeSourceURL})`;
}

export async function readJSONFile<T>(path: string): Promise<T> {
    return JSON.parse(await fs.readFile(path, 'utf-8')) as T;
}

export async function readTextFile(path: string): Promise<string> {
    return await fs.readFile(path, 'utf-8');
}

export async function readTextFileOrNull(path: string): Promise<string | null> {
    try {
        return await fs.readFile(path, 'utf-8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; // Treat missing file as no content.
        throw error;
    }
}

/** Looks up a sample data file's content type from its key, with dpuse-shared's table, so the bucket and the connectors
 *  describe a file the same way. A licence is text. Any other file the table does not cover still goes up, as
 *  'application/octet-stream', with a warning so its extension can be added. */
export function resolveSampleDataContentType(key: string): string {
    const name = key.slice(key.lastIndexOf('/') + 1);
    if (name === 'LICENSE') return 'text/plain';
    const extension = extractExtensionFromPath(name);
    if (!hasMimeTypeForExtension(extension)) console.warn(`⚠️  No content type for '${key}', so it is treated as 'application/octet-stream'. Add its extension to dpuse-shared.`);
    return lookupMimeTypeForExtension(extension);
}

// Creates any missing folders on the way, as a badge or report may be the first file written to its folder.
export async function writeJSONFile(filePath: string, data: object): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, `${JSON.stringify(data, undefined, 4)}\n`, 'utf-8'); // Ends with a newline, as Prettier and editors expect.
}

// Replaces the text between a pair of markers in 'README.md'.
export async function writeReadmeSection(content: string, startMarker: string, endMarker: string): Promise<void> {
    const originalContent = await readTextFile('./README.md');
    await writeTextFile('README.md', substituteText(originalContent, content, startMarker, endMarker));
}

export async function writeTextFile(path: string, data: string): Promise<void> {
    await fs.writeFile(path, data, 'utf-8');
}

// ── Log

export function logOperationHeader(text: string): void {
    const cyan = `${ESCAPE}[36m`;
    const reset = `${ESCAPE}[0m`;
    console.info(`${cyan}────────────────────────────────────────────────────────────────────────────────`);
    console.info(`▶️  ${text}${reset}`);
}

export function logOperationSuccess(message: string): void {
    console.info(`✅ ${message}`);
}

export function logStepHeader(text: string): void {
    console.info(text);
}

// ── Module

export function getModuleTypeConfig(configId: string): ModuleTypeConfig {
    const moduleTypeConfig = MODULE_TYPE_CONFIGS.find((config) => configId.startsWith(config.idPrefix));
    if (!moduleTypeConfig) throw new Error(`Failed to locate module type configuration for identifier '${configId}'.`);
    return moduleTypeConfig;
}

// ── Package

// 'purpose' completes the error message, e.g. 'document opening'.
export function resolveOwnerAndRepository(packageJSON: PackageJson, purpose: string): { owner: string; repository: string } {
    const repository = packageJSON.repository;
    const url = typeof repository === 'string' ? repository : repository?.url;
    if (url == null || url === '') throw new Error(`package.json 'repository' field is required to ${purpose}.`);

    const cleanedURL = url.replace(/^git\+/, '').replace(/\.git$/, '');
    const match = /github\.com[/:]([^/]+)\/([^/]+)$/.exec(cleanedURL);
    if (match?.[1] == null || match[2] == null) throw new Error(`Unable to parse GitHub owner/repo from '${url}'.`);

    return { owner: match[1], repository: match[2] };
}

// Reads from the GitHub API through 'gh'. Answers undefined for a 404, which is how some endpoints report a
// switched-off feature. Any other failure throws, so a missing login or network blip can't be written into the README
// as settings being off.
export async function readGitHubAPI(endpoint: string): Promise<string | undefined> {
    try {
        const { stdout } = await asyncExecFile('gh', ['api', endpoint]);
        return stdout;
    } catch (error) {
        if (String((error as { stderr?: unknown }).stderr).includes('HTTP 404')) return undefined;
        throw error;
    }
}

// The GitHub Apps that ran a check on the latest commit to 'main', by slug, such as 'sonarqubecloud'. An app that
// checks every push shows here without the project holding any file for it.
export async function readGitHubCheckAppSlugs(owner: string, repository: string): Promise<Set<string>> {
    const checkRuns = await readGitHubAPI(`repos/${owner}/${repository}/commits/main/check-runs?per_page=100`);
    const { check_runs: runs } = checkRuns === undefined ? { check_runs: [] } : (JSON.parse(checkRuns) as { check_runs: { app: { slug: string } | null }[] });
    return new Set(runs.map((run) => run.app?.slug).filter((slug) => slug !== undefined));
}

// ── Path

export async function getStatsForPath(path: string): Promise<Stats> {
    return await fs.stat(path);
}

// ── Project

// Connectors, presenters and tools also record the actions their source implements, so their configuration is built from it.
export async function buildModuleConfig(stepIcon: string, packageJSON: PackageJson, moduleTypeConfig: ModuleTypeConfig): Promise<ModuleConfig> {
    switch (moduleTypeConfig.typeId) {
        case 'connector':
            return await buildConnectorProjectConfig(stepIcon, packageJSON);
        // case 'context':
        //     return await buildContextProjectConfig(stepIcon, packageJSON);
        case 'presenter':
            return await buildPresenterProjectConfig(stepIcon, packageJSON);
        case 'tool':
            return await buildToolProjectConfig(stepIcon, packageJSON);
        default:
            return await buildProjectConfig(stepIcon, packageJSON);
    }
}

// 'npm version' writes the new version to the lock file as well as 'package.json'. The flag stops it committing and
// tagging, because the caller commits and the GitHub release adds the tag.
export async function bumpPackageVersion(stepIcon: string, packageJSON: PackageJson, path = './'): Promise<void> {
    const oldVersion = packageJSON.version;
    const newVersion = oldVersion == null ? '0.0.1' : 'patch';
    await execCommand(`${stepIcon} Bump project version`, 'npm', ['version', newVersion, '--no-git-tag-version', '--prefix', path]);

    const { version = 'unknown' } = await readJSONFile<PackageJson>(`${path}package.json`);
    packageJSON.version = version;
    if (oldVersion == null) {
        console.warn(`⚠️  Project version initialised to '${packageJSON.version}'.`);
    } else {
        console.info(`Project version bumped from '${oldVersion}' to '${packageJSON.version}'.`);
    }
}

// ── Source

// The public methods of every class in the source: the actions a connector or presenter implements. TypeScript is an
// optional peer, loaded only here, so projects that never read their source this way don't need it.
export async function extractOperationsFromSource<T>(source: string): Promise<T[]> {
    const { default: ts } = await import('typescript');
    const sourceFile = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true); // 'true' links each node to its parent, which the class check reads.
    const operations: T[] = [];
    const visit = (node: TypeScript.Node): void => {
        // A constructor isn't a method declaration, and a method written inside an object literal has no class as parent.
        if (ts.isMethodDeclaration(node) && ts.isClassLike(node.parent) && ts.isIdentifier(node.name)) {
            const isPrivate = node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.PrivateKeyword) ?? false;
            if (!isPrivate) operations.push(node.name.text as T);
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return operations;
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

async function buildConnectorProjectConfig(stepIcon: string, packageJSON: PackageJson): Promise<ConnectorConfig> {
    logStepHeader(`${stepIcon} Build connector project configuration`);

    const [configJSON, indexCode] = await Promise.all([readJSONFile<ConnectorConfig>('config.json'), readTextFile('src/index.ts')]);

    const response = safeParse(connectorConfigSchema, configJSON);
    if (!response.success) {
        console.error('❌  Configuration is invalid:');
        console.table(response.issues);
        throw new Error('Configuration is invalid');
    }

    const operations = await extractOperationsFromSource<ConnectorActionName>(indexCode);
    const usageId = determineConnectorUsageId(operations);

    return await processOperations<ConnectorConfig>(packageJSON, configJSON, operations, usageId);
}

async function buildPresenterProjectConfig(stepIcon: string, packageJSON: PackageJson): Promise<PresenterConfig> {
    logStepHeader(`${stepIcon} Build presenter project configuration`);

    const [configJSON, indexCode] = await Promise.all([readJSONFile<PresenterConfig>('config.json'), readTextFile('src/index.ts')]);

    const response = safeParse(presenterConfigSchema, configJSON);
    if (!response.success) {
        console.error('❌  Configuration is invalid:');
        console.table(response.issues);
        throw new Error('Configuration is invalid');
    }

    const operations = await extractOperationsFromSource<PresenterActionName>(indexCode);
    return await processOperations<PresenterConfig>(packageJSON, configJSON, operations);
}

// Only the 'parser' block is checked, because it is the one part of a tool's configuration that nothing else would catch a
// typo in. The other fields are not, as the tools' configurations have never carried all the fields the shared schema requires.
async function buildToolProjectConfig(stepIcon: string, packageJSON: PackageJson): Promise<ToolConfig> {
    const configJSON = (await buildProjectConfig(stepIcon, packageJSON)) as ToolConfig;

    const response = safeParse(toolConfigSchema.entries.parser, configJSON.parser); // Optional, so a tool with no parser passes.
    if (!response.success) {
        console.error("❌  The 'parser' configuration is invalid:");
        console.table(response.issues);
        throw new Error('Configuration is invalid');
    }

    const operations = await extractOperationsFromSource<string>(await readTextFile('src/index.ts'));
    return await processOperations<ToolConfig>(packageJSON, configJSON, operations);
}

async function buildProjectConfig(stepIcon: string, packageJSON: PackageJson): Promise<ModuleConfig> {
    logStepHeader(`${stepIcon} Build project configuration`);

    const configJSON = await readJSONFile<ModuleConfig>('config.json');
    if (packageJSON.name != null) configJSON.id = packageJSON.name.replace('@dpuse/', '');
    if (packageJSON.version != null) configJSON.version = packageJSON.version;
    configJSON.icon ??= await readTextFileOrNull('logo.svg');
    configJSON.iconDark ??= await readTextFileOrNull('logoDark.svg');
    await writeJSONFile('config.json', orderConfigKeys(configJSON));

    return configJSON;
}

async function processOperations<T extends OperationConfig>(packageJSON: PackageJson, configJSON: T, operations: string[], usageId?: string): Promise<T> {
    if (operations.length > 0) {
        console.info(`ℹ️  Implements ${String(operations.length)} operations:`);
        console.table(operations);
    } else console.warn('⚠️   Implements no operations');

    if (usageId === 'unknown') console.warn('⚠️   No usage identified');
    else if (usageId) console.info(`ℹ️  Supports '${usageId}' usage.`);

    if (packageJSON.name != null) configJSON.id = packageJSON.name.replace('@dpuse/', '').replace('@dpuse/', '');
    if (packageJSON.version != null) configJSON.version = packageJSON.version;
    configJSON.actionNames = operations;
    if (usageId !== undefined) configJSON.usageId = usageId;

    await writeJSONFile('config.json', orderConfigKeys(configJSON));

    return configJSON;
}

// Every module's config.json lists 'id', 'label' and 'description' first, then the other keys alphabetically, so configs
// read the same across modules and a newly added key lands in a predictable place rather than at the end.
function orderConfigKeys<T extends object>(configJSON: T): T {
    const leadingKeys = ['id', 'label', 'description'];
    const entries = Object.entries(configJSON);
    const leading = leadingKeys.flatMap((key) => entries.filter(([entryKey]) => entryKey === key));
    const rest = entries.filter(([key]) => !leadingKeys.includes(key)).toSorted(([a], [b]) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
    return Object.fromEntries([...leading, ...rest]) as T;
}

function substituteText(originalText: string, substituteText: string, startMarker: string, endMarker: string): string {
    const startIndex = originalText.indexOf(startMarker);
    const endIndex = originalText.indexOf(endMarker);
    if (startIndex === -1 || endIndex === -1) throw new Error(`Markers ${startMarker}-${endMarker} not found in content.`);
    const trimmedSubstitute = substituteText.trim();
    return `${originalText.slice(0, Math.max(0, startIndex + startMarker.length))}\n\n${trimmedSubstitute}\n\n${originalText.slice(Math.max(0, endIndex))}`;
}
