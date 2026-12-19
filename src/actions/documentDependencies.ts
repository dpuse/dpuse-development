// ── External Dependencies & Registrations
import { promises as fs } from 'node:fs';
import type { PackageJson } from 'type-fest';
import path from 'node:path';

// ── Local Framework
import { SHIPPED_PACKAGES_FILE_NAME } from '@/vite';
import type { ShippedPackagesRecord } from '@/vite';
import {
    clearDirectory,
    DEVELOPMENT_ONLY_PACKAGE_NAMES,
    logOperationHeader,
    logOperationSuccess,
    logStepHeader,
    readJSONFile,
    readTextFileOrNull,
    resolveOwnerAndRepository,
    spawnCommandToFile,
    writeJSONFile,
    writeReadmeSection
} from '@/utilities';
import { documentRustCrates, isLicenseAllowed, isLicenseIdentifier } from '@/utilities/rustCrates';
import type { RustCrate, RustCrateTreeItem } from '@/utilities/rustCrates';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface License {
    name: string;
    repository: string;
    licenseTypes: string;
    installedVersion: string;
    latestVersion: string;
    latestPublishedDate: string;
    author: string;
    publishedDate: string;
    licenseFiles: { label: string; path: string }[]; // Relative to the 'licenses' folder.
}

interface ProductionPackageLicense {
    licenses: string;
    repository?: string | undefined;
    publisher?: string | undefined;
    email?: string;
    path?: string | undefined;
    licenseFile?: string | undefined;
}

// The parts of a CycloneDX bill of materials that are read here.
interface CycloneDXBom {
    components?: CycloneDXComponent[];
}

interface CycloneDXComponent {
    group?: string; // An npm scope, such as '@vue'.
    name: string;
    version?: string;
    author?: string;
    licenses?: CycloneDXLicenseChoice[];
    externalReferences?: { type: string; url: string }[];
    properties?: { name: string; value: string }[];
    evidence?: { licenses?: CycloneDXLicenseChoice[] };
    components?: CycloneDXComponent[]; // A package's own copies of its dependencies, where their versions differ from the project's.
}

interface CycloneDXLicenseChoice {
    expression?: string;
    license?: { id?: string; name?: string; text?: { content: string; encoding?: string } };
}

interface PackageLock {
    packages?: Record<string, PackageLockEntry>;
}

interface PackageLockEntry {
    name?: string;
    version?: string;
    link?: boolean;
    resolved?: string;
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

interface RootPackage {
    name?: string;
    version?: string;
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
}

interface ShippedReadmeContext {
    allowedLicenses: string;
    licensesURL: string;
    productionNames: Set<string>;
    rustCrates: { crates: RustCrate[]; treeItems: RustCrateTreeItem[] } | null;
    shippedKeys: Set<string>;
}

interface ShippedTreeContext {
    licensesByKey: Map<string, License>;
    shippedKeys: Set<string>;
    shownKeys: Set<string>;
}

interface NpmPackageTree {
    version?: string;
    dependencies?: Record<string, NpmPackageTree>;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const START_MARKER = '<!-- DEPENDENCY_LICENSES_START -->';
const END_MARKER = '<!-- DEPENDENCY_LICENSES_END -->';
const LICENSES_HEADING = '## Dependency Licenses';
const SHIPPED_PACKAGES_RECORD_PATH = `bundle-analysis-reports/${SHIPPED_PACKAGES_FILE_NAME}`; // Written by the 'recordShippedPackages' build plugin.
const LICENSE_TREE_PATH = 'licenses/licenseTree.json';
const LICENSES_PATH = 'licenses/licenses.json';
const BOM_PATH = 'licenses/bom.json';
const PACKAGE_PATH_PROPERTY = 'cdx:npm:package:path';
const PLAIN_LICENSE_FILE_PATTERN = /^file: licen[cs]e(?:\.|$)/i;
const STAND_IN_LICENSE_FILE_PATTERN = /^(?:copying|readme)(?:\.|$)/i;
const NPM_REGISTRY_REQUEST_TIMEOUT = 10_000; // Without one, a request the registry never answers would hang the release.

const DEPENDENCY_TREE_FLAGS =
    "Packages flagged ❗ have a newer version available; ⚠️ indicates a package that hasn't been updated in the last 6 months or longer. Neither flag necessarily indicates a problem: we let new releases stabilise before upgrading, and some packages are mature and stable (have limited or no dependencies), so they require no active development.";
const DEPENDENCY_TREE_INTRO = `The dependency tree below lists every package in this project — direct and transitive — along with its installed version, release date, and update status. ${DEPENDENCY_TREE_FLAGS}`;
const SHIPPED_TREE_INTRO = `The dependency tree below shows how each package in the table above is reached — direct and transitive — along with its installed version, release date, and update status. A package that does not ship itself, such as one whose parts are bundled separately, is left out and what ships beneath it is shown in its place. ${DEPENDENCY_TREE_FLAGS}`;

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Checks the licences of the packages the project's build ships, or of its production dependencies where there is no
 *  build record. Updates the Dependency Licenses section of the README, writes 'licenses/licenses.json' and
 *  'licenses/licenseTree.json', and copies each package's licence to 'licenses/downloads'. */
export async function documentDependencies(allowedLicenses = 'MIT'): Promise<void> {
    try {
        logOperationHeader('Document Dependencies');

        const rootPackage = await readJSONFile<RootPackage>('package.json');

        const packageName = rootPackage.name ?? '';
        if (DEVELOPMENT_ONLY_PACKAGE_NAMES.has(packageName)) {
            await skipDependencyDocumentation(packageName);
            logOperationSuccess('Dependencies documented');
            return;
        }

        const licensesURL = buildLicensesURL(await readJSONFile<PackageJson>('package.json'));
        await clearDirectory('1️⃣  Clear downloaded licenses', 'licenses/downloads');
        const lockPackages = await readLockPackages();
        const shippedRecord = await readShippedRecord();

        if (shippedRecord === null) {
            // No build record, such as for a project not built with Vite: fall back to the declared dependencies.
            const unshippedPackages = listUnshippedPackages(lockPackages);
            await checkLicenses('2️⃣  Identify production licenses', allowedLicenses, [rootPackage.name ?? '', ...unshippedPackages], true);
            await spawnCommandToFile('3️⃣  Identify transitive dependencies', 'npm', ['ls', '--all', '--json', '--omit=dev'], LICENSE_TREE_PATH);
            await insertDeclaredLicensesIntoReadme('4️⃣ ', allowedLicenses, licensesURL, new Set(unshippedPackages));
        } else {
            const shippedKeys = collectShippedKeys(shippedRecord, lockPackages);
            const installedKeys = listInstalledKeys(lockPackages);
            const notShipped = installedKeys.filter((packageKey) => !shippedKeys.has(packageKey));
            // Not limited to production dependencies: a package listed for development, such as an icon set, still ships
            // when the build bundles it.
            await checkLicenses('2️⃣  Identify shipped licenses', allowedLicenses, [rootPackage.name ?? '', ...notShipped], false);
            warnOfMissingPackages(shippedKeys, new Set(installedKeys));
            // The whole installed tree, as a shipped package may be listed for development. Problems npm reports in the
            // development tools' part of it do not stop the tree being written.
            await spawnCommandToFile('3️⃣  Identify transitive dependencies', 'npm', ['ls', '--all', '--json'], LICENSE_TREE_PATH, true);
            const rustCrates = await documentRustCrates('4️⃣  Identify Rust crates compiled into the WebAssembly', allowedLicenses);
            const readmeContext = { allowedLicenses, licensesURL, productionNames: listProductionNames(rootPackage), rustCrates, shippedKeys };
            await insertShippedLicensesIntoReadme(rustCrates === null ? '4️⃣ ' : '5️⃣ ', readmeContext);
        }

        logOperationSuccess('Dependencies documented');
    } catch (error) {
        console.error('❌  Error documenting dependencies', error);
        process.exit(1);
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

async function skipDependencyDocumentation(name: string): Promise<void> {
    logStepHeader(`1️⃣  Skip: ${name} is a development-only tool and is never part of a production release.`);

    const message = `> [!WARNING]\n> Dependency licenses are not documented here: ${name} is a development-only tool and is never part of a production release.`;

    await writeReadmeSection(`${LICENSES_HEADING}\n\n${message}`, START_MARKER, END_MARKER);
}

async function insertDeclaredLicensesIntoReadme(stepIcon: string, allowedLicenses: string, licensesURL: string, unshippedPackages: Set<string>): Promise<void> {
    logStepHeader(`${stepIcon} Insert licenses into 'README.md'`);

    const licenseTree = await readJSONFile<NpmPackageTree>(LICENSE_TREE_PATH);
    const licensesByKey = await readLicenses();

    const licensesIntro = buildLicensesIntro(allowedLicenses, false);
    let licensesContent = `${licensesIntro}\n\n|Dependency|Version|License(s)|Document|\n|:-|:-:|:-|:-|\n`;
    for (const license of licensesByKey.values()) {
        licensesContent += formatLicenseRow(license, licensesURL);
    }

    const treeItems: string[] = [];
    if (licenseTree.dependencies != null) {
        walkTreeList(licenseTree.dependencies, licensesByKey, unshippedPackages, treeItems, 0);
    }
    const treeContent = `${DEPENDENCY_TREE_INTRO}\n\n${treeItems.join('\n')}`;

    await writeReadmeSection(`${LICENSES_HEADING}\n\n${licensesContent.trimEnd()}\n\n### Dependency Tree\n\n${treeContent}`, START_MARKER, END_MARKER);
}

// A table of exactly what the build ships, and the tree showing how each package is reached, with its release. Where
// the project has Rust code, the table gains a Type column and lists the npm packages before the Rust crates, and the
// tree is split in two, as neither kind of dependency can reach the other.
async function insertShippedLicensesIntoReadme(stepIcon: string, context: ShippedReadmeContext): Promise<void> {
    logStepHeader(`${stepIcon} Insert licenses into 'README.md'`);

    const { allowedLicenses, licensesURL, productionNames, rustCrates, shippedKeys } = context;
    const licensesByKey = await readLicenses();
    const crateLicensesByKey = new Map((rustCrates?.crates ?? []).map((crate) => [`${crate.name}@${crate.version}`, convertCrateToLicense(crate)]));
    const hasRustCrates = rustCrates !== null;
    const tableHeader = hasRustCrates ? '|Type|Dependency|Version|License(s)|Document|\n|:-|:-|:-:|:-|:-|' : '|Dependency|Version|License(s)|Document|\n|:-|:-:|:-|:-|';
    let licensesContent = `${buildLicensesIntro(allowedLicenses, true, hasRustCrates)}\n\n${tableHeader}\n`;
    for (const license of licensesByKey.values().toArray().toSorted(compareLicenses)) {
        licensesContent += formatLicenseRow(license, licensesURL, hasRustCrates ? 'JavaScript' : undefined);
    }
    for (const license of crateLicensesByKey.values().toArray().toSorted(compareLicenses)) {
        licensesContent += formatLicenseRow(license, licensesURL, 'Rust');
    }

    // Production dependencies first, so a package reached both ways is placed under the one that ships it.
    const licenseTree = await readJSONFile<NpmPackageTree>(LICENSE_TREE_PATH);
    const rootEntries = Object.entries(licenseTree.dependencies ?? {}).toSorted(([a], [b]) => Number(!productionNames.has(a)) - Number(!productionNames.has(b)));
    const treeItems: string[] = [];
    walkShippedTree(rootEntries, { licensesByKey, shippedKeys, shownKeys: new Set() }, treeItems, 0);
    const javaScriptTree = treeItems.length === 0 ? 'None.' : treeItems.join('\n');
    const rustTree = (rustCrates?.treeItems ?? []).map((item) => formatCrateTreeItem(item, crateLicensesByKey)).join('\n');
    const treeContent = hasRustCrates ? `${SHIPPED_TREE_INTRO}\n\n#### JavaScript\n\n${javaScriptTree}\n\n#### Rust\n\n${rustTree}` : `${SHIPPED_TREE_INTRO}\n\n${javaScriptTree}`;

    await writeReadmeSection(`${LICENSES_HEADING}\n\n${licensesContent.trimEnd()}\n\n### Dependency Tree\n\n${treeContent}`, START_MARKER, END_MARKER);
}

function compareLicenses(a: License, b: License): number {
    return a.name.localeCompare(b.name, 'en') || a.installedVersion.localeCompare(b.installedVersion, 'en');
}

function convertCrateToLicense(crate: RustCrate): License {
    return {
        name: crate.name,
        repository: crate.repository,
        licenseTypes: crate.licenseExpression,
        installedVersion: crate.version,
        latestVersion: crate.latestVersion,
        latestPublishedDate: crate.latestPublishedDate,
        author: '',
        publishedDate: crate.publishedDate,
        licenseFiles: crate.licenseFiles
    };
}

// The project's own crates head their part of the tree; they are this project's code, so have no licence row.
function formatCrateTreeItem(item: RustCrateTreeItem, crateLicensesByKey: Map<string, License>): string {
    const indent = '  '.repeat(item.depth);
    return item.isOwn
        ? `${indent}- **${item.name}** ${item.version} — this project's Rust code, compiled into its WebAssembly`
        : formatTreeItem(item.name, item.version, crateLicensesByKey.get(`${item.name}@${item.version}`), indent);
}

function listProductionNames(rootPackage: RootPackage): Set<string> {
    return new Set([...Object.keys(rootPackage.dependencies ?? {}), ...Object.keys(rootPackage.optionalDependencies ?? {}), ...Object.keys(rootPackage.peerDependencies ?? {})]);
}

async function readLicenses(): Promise<Map<string, License>> {
    const licenses = await readJSONFile<Record<string, ProductionPackageLicense>>(LICENSES_PATH);
    const licensesByKey = new Map<string, License>();
    for (const [key, value] of Object.entries(licenses)) {
        licensesByKey.set(key, parseLicenseEntry(key, value));
    }
    await Promise.all(
        licensesByKey.values().map(async (license) => {
            const data = await fetchNpmData(license.name, license.installedVersion);
            license.latestVersion = data.latestVersion;
            license.latestPublishedDate = data.latestPublishedDate;
            license.publishedDate = data.publishedDate;
        })
    );
    const unansweredNames = licensesByKey.values().flatMap((license) => (license.latestVersion === '' ? [license.name] : []));
    const unansweredList = [...unansweredNames].join(', ');
    if (unansweredList !== '') console.warn(`⚠️   No answer from the npm registry, so shown without release dates: ${unansweredList}`);
    return licensesByKey;
}

// Reads every installed package's licence from a CycloneDX bill of materials, leaves out the excluded packages, and
// stops if any that remain has a licence that is not allowed. Writes 'licenses/licenses.json' and copies each package's
// licence to 'licenses/downloads'.
async function checkLicenses(stepLabel: string, allowedLicenses: string, excludedKeys: string[], isProductionOnly: boolean): Promise<void> {
    // Problems npm reports in the development tools' part of the whole tree do not stop the licences being read.
    const scopeArguments = isProductionOnly ? ['--omit', 'dev'] : ['--ignore-npm-errors'];
    await spawnCommandToFile(stepLabel, 'cyclonedx-npm', [...scopeArguments, '--gather-license-texts', '--output-format', 'JSON'], BOM_PATH);
    const bom = await readJSONFile<CycloneDXBom>(BOM_PATH);
    await fs.rm(BOM_PATH, { force: true }); // Differs on every run and holds every licence text, so is not kept.

    const excludedKeySet = new Set(excludedKeys);
    const componentsByKey = new Map<string, CycloneDXComponent>();
    const components = listComponents(bom.components ?? []);
    for (const component of components) {
        const scope = component.group === undefined ? '' : `${component.group}/`;
        const packageKey = `${scope}${component.name}@${component.version ?? ''}`;
        if (!excludedKeySet.has(packageKey) && !componentsByKey.has(packageKey)) componentsByKey.set(packageKey, component);
    }

    const licenseNamesByKey = new Map(componentsByKey.entries().map(([packageKey, component]) => [packageKey, describeLicense(component)]));
    checkLicensesAllowed(licenseNamesByKey, allowedLicenses);

    const licenses: Record<string, ProductionPackageLicense> = {};
    const packageKeys = componentsByKey.keys().toArray().toSorted(compareKeys);
    for (const packageKey of packageKeys) {
        const component = componentsByKey.get(packageKey);
        if (component === undefined) continue;
        const packagePath = component.properties?.find((property) => property.name === PACKAGE_PATH_PROPERTY)?.value;
        licenses[packageKey] = {
            licenses: licenseNamesByKey.get(packageKey) ?? 'UNKNOWN',
            repository: formatRepositoryLink(component),
            publisher: component.author,
            path: packagePath,
            licenseFile: await writeLicenseFile(packageKey, component, packagePath)
        };
    }
    await writeJSONFile(LICENSES_PATH, licenses);
}

// Every package in the bill of materials, including the copies nested inside the package that installed them.
function listComponents(components: CycloneDXComponent[]): CycloneDXComponent[] {
    return components.flatMap((component) => [component, ...listComponents(component.components ?? [])]);
}

// Ordered by character code, as the licence table follows this order and an upper-case name sorts before a lower-case one.
function compareKeys(a: string, b: string): number {
    if (a === b) return 0;
    return a < b ? -1 : 1;
}

// A package's licence as one name. Several declared licences are a choice between them. A licence that is not a
// standard one is declared as a file to read or a web page, and is shown as 'Custom:' with that file or page.
function describeLicense(component: CycloneDXComponent): string {
    const names = new Set<string>();
    const choices = component.licenses ?? [];
    for (const choice of choices) {
        const name = choice.expression ?? choice.license?.id ?? choice.license?.name;
        if (name === undefined) continue;
        const fileName = /^SEE LICENSE IN (.+)$/i.exec(name)?.[1];
        const isWebPage = /^https?:\/\//.test(name);
        if (fileName === undefined) names.add(isWebPage ? `Custom: ${name}` : name);
        else names.add(`Custom: ${fileName}`);
    }
    if (names.size === 0) return 'UNKNOWN';
    const [firstName = '', ...otherNames] = names;
    return otherNames.length === 0 ? firstName : `(${[firstName, ...otherNames].join(' OR ')})`;
}

// A standard licence is checked as an SPDX expression: 'MIT OR Apache-2.0' needs either, '(MIT AND CC-BY-3.0)' needs
// both. Any other allowed name, such as 'Custom: LICENSE.md' or a licence page, is looked for within the licence's name.
// With no licences named, nothing is checked.
function checkLicensesAllowed(licenseNamesByKey: Map<string, string>, allowedLicenses: string): void {
    const allowedNames = allowedLicenses.split(';').filter((name) => name !== '');
    if (allowedNames.length === 0) return;
    const standardNames = allowedNames.filter((name) => isLicenseIdentifier(name));
    const otherNames = allowedNames.filter((name) => !isLicenseIdentifier(name));
    const failures = licenseNamesByKey
        .entries()
        .filter(([, licenseName]) => !isLicenseAllowed(licenseName, standardNames) && otherNames.every((name) => !licenseName.includes(name)))
        .map(([packageKey, licenseName]) => `${packageKey} (${licenseName})`)
        .toArray();
    if (failures.length > 0) throw new Error(`Packages with licences not allowed: ${failures.join(', ')}.`);
}

// The package's repository as a web address, or nothing where it names none, so the npm page is linked instead.
function formatRepositoryLink(component: CycloneDXComponent): string | undefined {
    const repositoryURL = component.externalReferences?.find((reference) => reference.type === 'vcs')?.url;
    // A package in a shared repository adds its folder after '#'.
    return repositoryURL
        ?.split('#', 1)[0]
        ?.replace('git+ssh://git@', 'git://')
        .replace('git+https://github.com', 'https://github.com')
        .replace('git://github.com', 'https://github.com')
        .replace('git@github.com:', 'https://github.com/')
        .replace(/\.git$/, '');
}

// Writes the package's licence to 'licenses/downloads' and returns its path below 'licenses', or nothing where the
// package has neither a licence file nor a stand-in for one.
async function writeLicenseFile(packageKey: string, component: CycloneDXComponent, packagePath: string | undefined): Promise<string | undefined> {
    const licenseFiles = component.evidence?.licenses ?? [];
    const licenseFile = licenseFiles.find((choice) => PLAIN_LICENSE_FILE_PATTERN.test(choice.license?.name ?? '')) ?? licenseFiles[0];
    const licenseText = licenseFile?.license?.text;
    const encoding = licenseText?.encoding === 'base64' ? 'base64' : 'utf-8';
    const content = licenseText === undefined ? await readStandInLicense(packagePath) : Buffer.from(licenseText.content, encoding);
    if (content === undefined) return undefined;
    const copiedPath = `downloads/${packageKey}-LICENSE.txt`;
    await fs.mkdir(path.dirname(path.join('licenses', copiedPath)), { recursive: true });
    await fs.writeFile(path.join('licenses', copiedPath), content);
    return copiedPath;
}

// A package with no licence file often states its licence in 'COPYING' or its README, so that is copied in its place.
async function readStandInLicense(packagePath: string | undefined): Promise<Buffer | undefined> {
    if (packagePath === undefined) return undefined;
    try {
        const fileNames = await fs.readdir(packagePath);
        const fileName = fileNames.filter((candidate) => STAND_IN_LICENSE_FILE_PATTERN.test(candidate)).toSorted((a, b) => a.localeCompare(b, 'en'))[0];
        return fileName === undefined ? undefined : await fs.readFile(path.join(packagePath, fileName));
    } catch {
        return undefined; // The package's folder cannot be read, so it is shown without a licence file.
    }
}

async function readLockPackages(): Promise<Record<string, PackageLockEntry>> {
    const lockText = await readTextFileOrNull('package-lock.json');
    return lockText === null ? {} : ((JSON.parse(lockText) as PackageLock).packages ?? {});
}

async function readShippedRecord(): Promise<ShippedPackagesRecord | null> {
    const recordText = await readTextFileOrNull(SHIPPED_PACKAGES_RECORD_PATH);
    return recordText === null ? null : (JSON.parse(recordText) as ShippedPackagesRecord);
}

// The recorded packages, plus each package the build leaves to be installed by name, with whatever that one brings.
function collectShippedKeys(record: ShippedPackagesRecord, lockPackages: Record<string, PackageLockEntry>): Set<string> {
    const shippedKeys = new Set(record.packages);
    for (const externalName of record.external) {
        const lockPath = resolveLockPath(lockPackages, '', externalName);
        if (lockPath === undefined) continue;
        for (const shippedPath of [lockPath, ...findShippedPaths(lockPackages, lockPath)]) {
            const entry = lockPackages[shippedPath];
            if (entry?.version !== undefined) shippedKeys.add(formatPackageKey(shippedPath, entry));
        }
    }
    return shippedKeys;
}

function listInstalledKeys(lockPackages: Record<string, PackageLockEntry>): string[] {
    const installedKeys = new Set<string>();
    for (const [lockPath, entry] of Object.entries(lockPackages)) {
        if (lockPath !== '' && entry.version !== undefined) installedKeys.add(formatPackageKey(lockPath, entry));
    }
    return [...installedKeys];
}

// A recorded package that is not installed means the record is from an older build, so its licence goes unchecked.
function warnOfMissingPackages(shippedKeys: Set<string>, installedKeys: Set<string>): void {
    const missingKeys = [...shippedKeys.difference(installedKeys)];
    if (missingKeys.length > 0) console.warn(`⚠️   Not installed, so not checked; rebuild to refresh the record: ${missingKeys.join(', ')}`);
}

function formatPackageKey(lockPath: string, entry: PackageLockEntry): string {
    const name = entry.name ?? lockPath.slice(lockPath.lastIndexOf('node_modules/') + 'node_modules/'.length);
    return `${name}@${String(entry.version)}`;
}

// Packages installed but never shipped, as 'name@version'. A package ships when the project's own dependencies reach it
// through dependencies, optional dependencies or required peers. Optional peers are not followed: TypeScript as
// valibot's optional peer, or Vite as vue-router's, is installed only because a development tool needs it. The tree is
// walked rather than npm's 'dev' flags trusted, as npm marks some packages under a development-only one as merely
// 'optional', such as lightningcss's platform binary under Vite. The licence checker follows every link, so without
// this it would count such packages as shipped. A package also installed, at the same version, for a shipped reason is kept.
function listUnshippedPackages(lockPackages: Record<string, PackageLockEntry>): string[] {
    const shippedPaths = findShippedPaths(lockPackages, '');
    const shipped = new Set<string>();
    const unshipped = new Set<string>();
    for (const [lockPath, entry] of Object.entries(lockPackages)) {
        if (lockPath === '' || entry.version === undefined) continue;
        const packageKey = formatPackageKey(lockPath, entry);
        if (shippedPaths.has(lockPath)) shipped.add(packageKey);
        else unshipped.add(packageKey);
    }
    return unshipped
        .values()
        .filter((packageKey) => !shipped.has(packageKey))
        .toArray();
}

// The lock file paths reached from a starting entry, the project's own by default, following the links that ship with a package.
function findShippedPaths(packages: Record<string, PackageLockEntry>, startPath: string): Set<string> {
    const shippedPaths = new Set<string>();
    const pendingPaths = [startPath];
    while (pendingPaths.length > 0) {
        const fromPath = pendingPaths.pop() ?? '';
        const entry = packages[fromPath];
        if (entry === undefined) continue;
        for (const name of listShippedDependencyNames(entry)) {
            const lockPath = resolveLockPath(packages, fromPath, name);
            if (lockPath === undefined || shippedPaths.has(lockPath)) continue;
            shippedPaths.add(lockPath);
            pendingPaths.push(lockPath);
        }
    }
    return shippedPaths;
}

function listShippedDependencyNames(entry: PackageLockEntry): string[] {
    const requiredPeerNames = Object.keys(entry.peerDependencies ?? {}).filter((name) => entry.peerDependenciesMeta?.[name]?.optional !== true);
    return [...Object.keys(entry.dependencies ?? {}), ...Object.keys(entry.optionalDependencies ?? {}), ...requiredPeerNames];
}

// Finds a dependency where Node would: in the package's own 'node_modules', then in each enclosing one up to the
// project's. A linked package, such as a workspace, resolves to the folder it links to.
function resolveLockPath(packages: Record<string, PackageLockEntry>, fromPath: string, name: string): string | undefined {
    let basePath = fromPath;
    for (;;) {
        const candidatePath = basePath === '' ? `node_modules/${name}` : `${basePath}/node_modules/${name}`;
        const entry = packages[candidatePath];
        if (entry !== undefined) return entry.link === true && entry.resolved !== undefined ? entry.resolved : candidatePath;
        if (basePath === '') return undefined;
        const parentIndex = basePath.lastIndexOf('/node_modules/');
        basePath = parentIndex === -1 ? '' : basePath.slice(0, parentIndex);
    }
}

function buildLicensesIntro(allowedLicenses: string, isFromBuild: boolean, hasRustCrates = false): string {
    // Only a standard licence is known to allow commercial use. Any other, such as a paid one, is used on its own terms.
    const allowedNames = allowedLicenses.split(';');
    const standardNames = allowedNames.filter((name) => isLicenseIdentifier(name));
    const otherNames = allowedNames.filter((name) => !isLicenseIdentifier(name));
    const standardText = standardNames.length === 0 ? '' : `${formatLicenseListText(standardNames)}, all of which allow commercial use`;
    const otherText = otherNames.length === 0 ? '' : `${formatLicenseListText(otherNames)}, whose own terms decide whether commercial use is allowed`;
    const licenseListText = [standardText, otherText].filter((text) => text !== '').join(', or ');
    const tools = hasRustCrates
        ? '[CycloneDX](https://github.com/CycloneDX/cyclonedx-node-npm) and [cargo tree](https://doc.rust-lang.org/cargo/commands/cargo-tree.html)'
        : '[CycloneDX](https://github.com/CycloneDX/cyclonedx-node-npm)';
    const buildScope =
        "The following table lists every package whose code, styles or assets are included in this project's build, as recorded by the build itself. Modules loaded at run time are not included; each documents its own.";
    const rustScope =
        ' It also lists every Rust crate compiled into its WebAssembly, as resolved by Cargo; macros and other crates used only while compiling put none of their code in it, so are left out.';
    const fromBuildScope = hasRustCrates ? `${buildScope}${rustScope}` : buildScope;
    const scope = isFromBuild
        ? fromBuildScope
        : 'The following table lists all production dependencies. This project has no build record, so the list is taken from its declared dependencies.';
    return `License data is updated each time \`npm run document\` is run, using ${tools}. ${scope} These dependencies have been checked and confirmed to use ${licenseListText}. All are used as published. Where the build has to adjust a dependency so it can be bundled, the adjustment only affects how its files are located and loaded, never what the code does. Developers cloning this repository should independently verify development dependencies.`;
}

function formatLicenseListText(licenses: string[]): string {
    if (licenses.length === 1) return licenses[0] ?? '';
    return licenses.length === 2 ? `${String(licenses[0])} or ${String(licenses[1])}` : `${licenses.slice(0, -1).join(', ')}, or ${String(licenses.at(-1))}`;
}

function parseLicenseEntry(key: string, value: ProductionPackageLicense): License {
    const lastAt = key.lastIndexOf('@');
    const name = lastAt > 0 ? key.slice(0, lastAt) : key;
    const installedVersion = lastAt > 0 ? key.slice(lastAt + 1) : '';
    return {
        name,
        repository: value.repository ?? `https://www.npmjs.com/package/${name}`,
        licenseTypes: value.licenses,
        installedVersion,
        author: value.publisher ?? '',
        latestVersion: '',
        latestPublishedDate: '',
        publishedDate: '',
        licenseFiles: value.licenseFile == null ? [] : [{ label: 'LICENSE', path: value.licenseFile }]
    };
}

async function fetchNpmData(name: string, version: string): Promise<{ latestVersion: string; latestPublishedDate: string; publishedDate: string }> {
    try {
        const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(NPM_REGISTRY_REQUEST_TIMEOUT) });
        if (response.ok) {
            const data = (await response.json()) as { 'dist-tags'?: Record<string, string>; time?: Record<string, string> };
            const distributionTags = new Map(Object.entries(data['dist-tags'] ?? {}));
            const timeMap = new Map(Object.entries(data.time ?? {}));
            const latestVersion = distributionTags.get('latest') ?? '';
            const publishedDate = timeMap.get(version) ?? '';
            const latestPublishedDate = latestVersion === version ? '' : (timeMap.get(latestVersion) ?? '');
            return { latestVersion, latestPublishedDate, publishedDate };
        }
    } catch {
        // Ignore network errors and timeouts.
    }
    return { latestVersion: '', latestPublishedDate: '', publishedDate: '' };
}

// The 'licenses' folder on GitHub. A README is also shown away from GitHub, such as by sites that copy it from npm,
// where a relative link can resolve against the package's homepage instead, so each licence link is a full address.
function buildLicensesURL(packageJSON: PackageJson): string {
    const { owner, repository } = resolveOwnerAndRepository(packageJSON, 'link licence files');
    return `https://github.com/${owner}/${repository}/blob/main/licenses`;
}

// The type, 'JavaScript' or 'Rust', is only given where the table holds both.
function formatLicenseRow(license: License, licensesURL: string, typeLabel?: string): string {
    const licenseLink =
        license.licenseFiles.length === 0
            ? '⚠️  No license file'
            : license.licenseFiles.map((licenseFile) => `[${licenseFile.label}](${licensesURL}/${licenseFile.path})`).join(' ');
    const typeCell = typeLabel === undefined ? '' : `|${typeLabel}`;
    return `${typeCell}|[${license.name}](${license.repository})|${license.installedVersion}|${license.licenseTypes}|${licenseLink}|\n`;
}

function walkTreeList(dependencies: Record<string, NpmPackageTree>, licensesByKey: Map<string, License>, unshippedPackages: Set<string>, items: string[], depth: number): void {
    const indent = '  '.repeat(depth);
    for (const [name, node] of Object.entries(dependencies)) {
        // npm lists optional peers that nothing installs, such as '@opentelemetry/api' for '@tanstack/ai', with no version.
        if (node.version === undefined) continue;
        const version = node.version;
        if (unshippedPackages.has(`${name}@${version}`)) continue;
        items.push(formatTreeItem(name, version, licensesByKey.get(`${name}@${version}`), indent));
        if (node.dependencies != null) {
            walkTreeList(node.dependencies, licensesByKey, unshippedPackages, items, depth + 1);
        }
    }
}

// Lists each shipped package where it is reached. A package that does not ship, such as 'vue' whose '@vue/*' parts are
// bundled, or a development tool, is passed over and what ships beneath it is listed in its place. A package reached
// that way is listed once only, as it is already listed wherever a shipped package reaches it, and never twice beneath
// the same package. 'passedOverKeys' is given while walking beneath a package that was passed over, and holds what is
// already listed at this level.
function walkShippedTree(entries: [string, NpmPackageTree][], context: ShippedTreeContext, items: string[], depth: number, passedOverKeys?: Set<string>): void {
    const levelKeys = passedOverKeys ?? new Set<string>();
    for (const [name, node] of entries) {
        if (node.version === undefined) continue;
        const packageKey = `${name}@${node.version}`;
        const childEntries = Object.entries(node.dependencies ?? {});
        if (!context.shippedKeys.has(packageKey)) {
            walkShippedTree(childEntries, context, items, depth, levelKeys);
            continue;
        }
        if (levelKeys.has(packageKey) || (passedOverKeys !== undefined && context.shownKeys.has(packageKey))) continue;
        levelKeys.add(packageKey);
        context.shownKeys.add(packageKey);
        items.push(formatTreeItem(name, node.version, context.licensesByKey.get(packageKey), '  '.repeat(depth)));
        walkShippedTree(childEntries, context, items, depth + 1);
    }
}

function formatTreeItem(name: string, version: string, license: License | undefined, indent: string): string {
    const nameLink = license == null ? name : `[${name}](${license.repository})`;
    return `${indent}- **${nameLink}** ${version}${formatVersionDetail(license)}`;
}

function formatVersionDetail(license: License | undefined): string {
    if (license == null) return '';
    const published = license.publishedDate ? determineLatestAge(license.publishedDate.split('T', 1)[0]) : '';
    // npm's 'latest' can be older than what is installed, such as a pre-release line, so it must also have been released later.
    const isLatestOlder = license.publishedDate !== '' && license.latestPublishedDate !== '' && Date.parse(license.latestPublishedDate) <= Date.parse(license.publishedDate);
    const isOutdated = license.latestVersion !== '' && license.latestVersion !== license.installedVersion && !isLatestOlder;
    if (!isOutdated) return published === '' ? '' : ` — ${published}`;
    const latestAge = license.latestPublishedDate ? determineLatestAge(license.latestPublishedDate.split('T', 1)[0]) : '';
    const latestClause = latestAge === '' ? `latest: ${license.latestVersion} ❗` : `latest: ${license.latestVersion} — ${latestAge} ❗`;
    return published === '' ? ` — → ${latestClause}` : ` — ${published} → ${latestClause}`;
}

function determineLatestAge(momentString?: string): string {
    if (momentString == null || momentString === '') return 'n/a';

    const dateString = momentString.split('T', 1)[0];
    if (dateString == null || dateString === '') return 'n/a';

    const input = new Date(dateString);
    const now = new Date();
    let months = (now.getFullYear() - input.getFullYear()) * 12 + (now.getMonth() - input.getMonth());
    if (now.getDate() < input.getDate()) months -= 1;

    if (months === 0) return `this month: ${dateString}`;
    if (months === 1) return `1 mth ago: ${dateString}`;
    return months <= 6 ? `${String(months)} mths ago: ${dateString}` : `${String(months)} mths ago: ${dateString} ⚠️`;
}
