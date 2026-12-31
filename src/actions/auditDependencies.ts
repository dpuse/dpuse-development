// ── External Dependencies & Registrations
import type { PackageJson } from 'type-fest';
import { array, type InferOutput, isoDate, optional, pipe, safeParse, strictObject, string } from 'valibot';

// ── Local Framework
import { DEVELOPMENT_ONLY_PACKAGE_NAMES, logOperationHeader, logOperationSuccess, logStepHeader, readJSONFile, readTextFileOrNull, spawnCommandForOutput } from '@/utilities';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// A flaw 'npm audit' reports against a package. The other entries in a package's 'via' list are the names of the
// packages the flaw reaches it through.
interface AuditAdvisory {
    name: string;
    severity: string;
    title: string;
    url: string;
}

type IgnoredAdvisory = InferOutput<typeof ignoredAdvisorySchema>;

// A flaw every project ignores until the packages that pin the flawed version move to the fixed one.
interface SharedIgnoredFlaw {
    advisoryIds: string[];
    fixedVersion: string;
    packageName: string;
    pinnedBy: string[];
    reason: string;
    reviewBy: string;
}

type IgnoredAdvisoryLists = InferOutput<typeof ignoredAdvisoryListsSchema>;

// What 'npm view --json' writes about a package, or about why it could not read it.
interface PackageView {
    dependencies?: Record<string, string>;
    error?: { summary: string };
    name?: string;
}

interface AuditReport {
    error?: { summary: string };
    vulnerabilities?: Record<string, { via: (AuditAdvisory | string)[] }>;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const BLOCKING_SEVERITIES = new Set(['critical', 'high']);

// ── Ignored Advisories ─ The advisories a project's audit ignores because they have no fix yet, kept in a file in the
// project. An advisory is then ignored only where its reason holds, and adding one needs no release of this package.
// 'advisories' holds high or critical ones in development tools that cannot reach a release or the publish
// credentials. 'shippedAdvisories' holds ones in shipped dependencies whose flawed code never reaches users, and is the
// only list the shipped check reads, so a development entry cannot hide a flaw users would install. Remove an entry
// once a fix is released. After an entry's 'reviewBy' date the audit warns, so it is checked again rather than kept by
// habit.
const SHARED_LIST_PACKAGE_NAME = '@dpuse/dpuse-development';
const IGNORED_ADVISORIES_PATH = 'auditIgnore.json';
const ignoredAdvisorySchema = strictObject({ id: string(), reason: string(), reviewBy: pipe(string(), isoDate()) });
const ignoredAdvisoryListsSchema = strictObject({ advisories: optional(array(ignoredAdvisorySchema), []), shippedAdvisories: optional(array(ignoredAdvisorySchema), []) });

// ── Shared Ignored Flaws ─ High or critical flaws in development tools that most projects install, listed once here
// rather than in every project's file. The check of shipped dependencies never reads them, so a project that ships the
// flawed package still fails. The audit and dependency check of this package say when an entry can be removed.
const SHARED_IGNORED_FLAWS: SharedIgnoredFlaw[] = [
    {
        advisoryIds: ['GHSA-25qv-j4h4-x525', 'GHSA-8862-65x6-997w', 'GHSA-rx28-c24h-x234', 'GHSA-w7p6-25gg-jppr'],
        fixedVersion: '8.23.4',
        packageName: 'ws',
        pinnedBy: ['miniflare', '@cloudflare/vite-plugin'],
        reason: "'ws', pinned by Cloudflare's development tools, where the flaws can only crash or stall a local dev server",
        reviewBy: '2027-01-31'
    }
];

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Audit the project's dependencies for known security vulnerabilities. */
export async function auditDependencies(): Promise<void> {
    try {
        logOperationHeader('Audit Dependencies');

        // Users install these packages, so a vulnerability of any severity fails the audit, unless it is on the shipped
        // allow list. A development-only package ships nothing to users, so all its dependencies are checked as dev
        // tools below.
        const packageJSON = await readJSONFile<PackageJson>('package.json');
        const ignoredAdvisoryLists = await readIgnoredAdvisoryLists();
        if (DEVELOPMENT_ONLY_PACKAGE_NAMES.has(packageJSON.name ?? '')) {
            logStepHeader(`1️⃣  Shipped dependencies NOT checked: ${packageJSON.name ?? ''} is a development-only tool`);
            await reportRemovableSharedFlaws();
        } else {
            const shippedOutput = await spawnCommandForOutput('1️⃣  Check shipped dependencies for any vulnerability', 'npm', ['audit', '--omit=dev', '--json']);
            const shippedReport = JSON.parse(shippedOutput) as AuditReport;
            if (shippedReport.error !== undefined) throw new Error(shippedReport.error.summary);

            const shippedAdvisories = checkAdvisories(listAdvisories(shippedReport), ignoredAdvisoryLists.shippedAdvisories, true);
            if (shippedAdvisories.length > 0) throw new Error(`${String(shippedAdvisories.length)} vulnerabilities found in shipped dependencies`);
        }

        // Dev tools run during publishing, where they could reach the publish credentials, so high and critical flaws
        // fail. Lesser ones often await an upstream fix, so they pass, as do the ignored advisories.
        const output = await spawnCommandForOutput('2️⃣  Check all dependencies for high or critical vulnerabilities', 'npm', ['audit', '--json']);
        const report = JSON.parse(output) as AuditReport;
        if (report.error !== undefined) throw new Error(report.error.summary);

        const blockingAdvisories = checkAdvisories(listAdvisories(report), listAllIgnoredAdvisories(ignoredAdvisoryLists), false);
        if (blockingAdvisories.length > 0) throw new Error(`${String(blockingAdvisories.length)} high or critical vulnerabilities found`);

        logOperationSuccess('Dependencies audited');
    } catch (error) {
        console.error('❌  Error auditing dependencies', error);
        process.exit(1);
    }
}

/** Names the high or critical advisories 'npm audit' reports that the CI audit ignores, as npm's own report cannot. */
export async function reportIgnoredAdvisories(label: string): Promise<void> {
    const report = JSON.parse(await spawnCommandForOutput(label, 'npm', ['audit', '--json'])) as AuditReport;
    if (report.error !== undefined) {
        console.warn(`⚠️  Could not check the allow list: ${report.error.summary}`);
        return;
    }

    const ignoredAdvisories = listAllIgnoredAdvisories(await readIgnoredAdvisoryLists());
    let ignoredCount = 0;
    for (const advisory of listAdvisories(report)) {
        const ignoredAdvisory = BLOCKING_SEVERITIES.has(advisory.severity) ? findIgnoredAdvisory(advisory, ignoredAdvisories) : undefined;
        if (ignoredAdvisory === undefined) continue;
        console.warn(`⚠️  ${ignoredAdvisory.id} ('${advisory.name}') is on the allow list, so the CI audit ignores it: ${ignoredAdvisory.reason}`);
        ignoredCount++;
    }
    if (ignoredCount === 0) console.info('ℹ️  None of the reported advisories are on the allow list');
}

/** Names the shared ignored flaws that can be removed, because the latest release of every package that pinned the
 *  flawed version now accepts the fixed one. Only this package's own project is told, as only it can remove them. */
export async function reportRemovableSharedFlaws(): Promise<void> {
    const packageJSON = await readJSONFile<PackageJson>('package.json');
    if (packageJSON.name !== SHARED_LIST_PACKAGE_NAME) return;

    for (const flaw of SHARED_IGNORED_FLAWS) {
        try {
            const waitingFor: string[] = [];
            for (const pinningPackageName of flaw.pinnedBy) {
                const range = await fetchLatestDependencyRange(pinningPackageName, flaw.packageName);
                if (range !== undefined && !isFixAllowed(range, flaw.fixedVersion)) waitingFor.push(`'${pinningPackageName}' (pins ${range})`);
            }
            if (waitingFor.length === 0) {
                console.warn(`⚠️  '${flaw.packageName}' is fixed upstream. Update the projects, then remove its entry from SHARED_IGNORED_FLAWS`);
            } else {
                console.info(`ℹ️  '${flaw.packageName}' stays on the shared ignore list, waiting for ${waitingFor.join(' and ')}`);
            }
        } catch (error) {
            // Only a reminder, so a registry that cannot be reached does not fail the audit.
            console.warn(`⚠️  Could not check whether '${flaw.packageName}' is fixed upstream: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// A project with no file ignores nothing. A file that cannot be read as the lists stops the audit, as a mistyped entry
// would otherwise ignore nothing without saying so.
async function readIgnoredAdvisoryLists(): Promise<IgnoredAdvisoryLists> {
    const text = await readTextFileOrNull(IGNORED_ADVISORIES_PATH);
    if (text === null) return { advisories: [], shippedAdvisories: [] };

    const result = safeParse(ignoredAdvisoryListsSchema, JSON.parse(text));
    if (result.success) return result.output;
    const issueTexts = result.issues.map((issue) => `${issue.path?.map((item) => String(item.key)).join('.') ?? 'file'}: ${issue.message}`);
    throw new Error(`'${IGNORED_ADVISORIES_PATH}' is not valid. ${issueTexts.join('; ')}`);
}

function listAllIgnoredAdvisories(lists: IgnoredAdvisoryLists): IgnoredAdvisory[] {
    const sharedAdvisories = SHARED_IGNORED_FLAWS.flatMap(({ advisoryIds, reason, reviewBy }) => advisoryIds.map((id) => ({ id, reason, reviewBy })));
    return [...lists.advisories, ...lists.shippedAdvisories, ...sharedAdvisories];
}

/** The version range the latest release of a package asks for, or undefined when it no longer uses the dependency. */
async function fetchLatestDependencyRange(packageName: string, dependencyName: string): Promise<string | undefined> {
    const output = await spawnCommandForOutput(`🔎  Check which '${dependencyName}' the latest '${packageName}' uses`, 'npm', [
        'view',
        `${packageName}@latest`,
        'name',
        'dependencies',
        '--json'
    ]);
    const parsedOutput = JSON.parse(output) as PackageView | PackageView[]; // npm 12 lists the matching versions, even when there is only one.
    const packageView = Array.isArray(parsedOutput) ? parsedOutput[0] : parsedOutput;
    if (packageView?.name !== packageName) throw new Error(packageView?.error?.summary ?? `npm returned no details of '${packageName}'`);
    return packageView.dependencies?.[dependencyName];
}

// An exact version must be the fixed one or later. Any other range, such as '^8.23.1', lets npm install the fix.
function isFixAllowed(range: string, fixedVersion: string): boolean {
    return !/^\d+\.\d+\.\d+$/u.test(range) || range.localeCompare(fixedVersion, 'en', { numeric: true }) >= 0;
}

/** Reports each advisory severe enough to fail the audit, as ignored or blocking, and returns the blocking ones. */
function checkAdvisories(advisories: AuditAdvisory[], ignoredAdvisories: IgnoredAdvisory[], isAnySeverityBlocking: boolean): AuditAdvisory[] {
    const today = new Date().toISOString().slice(0, 10);
    const blockingAdvisories: AuditAdvisory[] = [];

    for (const advisory of advisories) {
        if (!isAnySeverityBlocking && !BLOCKING_SEVERITIES.has(advisory.severity)) continue;

        const ignoredAdvisory = findIgnoredAdvisory(advisory, ignoredAdvisories);
        if (ignoredAdvisory === undefined) {
            console.error(`❌  ${advisory.severity} '${advisory.name}': ${advisory.title} (${advisory.url})`);
            blockingAdvisories.push(advisory);
        } else if (ignoredAdvisory.reviewBy < today) {
            console.warn(`⚠️  Ignored ${ignoredAdvisory.id}, but its review date ${ignoredAdvisory.reviewBy} has passed: ${ignoredAdvisory.reason}`);
        } else {
            console.info(`ℹ️  Ignored ${ignoredAdvisory.id}: ${ignoredAdvisory.reason}`);
        }
    }

    return blockingAdvisories;
}

// npm names an advisory only by its URL, which ends in the id.
function findIgnoredAdvisory(advisory: AuditAdvisory, ignoredAdvisories: IgnoredAdvisory[]): IgnoredAdvisory | undefined {
    const id = advisory.url.slice(advisory.url.lastIndexOf('/') + 1);
    return ignoredAdvisories.find((ignored) => ignored.id === id);
}

/** The distinct advisories in an 'npm audit --json' report. */
function listAdvisories(report: AuditReport): AuditAdvisory[] {
    const advisories = new Map<string, AuditAdvisory>();
    const vulnerabilities = Object.values(report.vulnerabilities ?? {});
    for (const vulnerability of vulnerabilities) {
        for (const cause of vulnerability.via) if (typeof cause !== 'string') advisories.set(cause.url, cause);
    }
    return advisories.values().toArray();
}
