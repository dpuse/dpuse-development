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

type IgnoredAdvisoryLists = InferOutput<typeof ignoredAdvisoryListsSchema>;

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
const IGNORED_ADVISORIES_PATH = 'auditIgnore.json';
const ignoredAdvisorySchema = strictObject({ id: string(), reason: string(), reviewBy: pipe(string(), isoDate()) });
const ignoredAdvisoryListsSchema = strictObject({ advisories: optional(array(ignoredAdvisorySchema), []), shippedAdvisories: optional(array(ignoredAdvisorySchema), []) });

// ── Shared Ignored Advisories ─ High or critical ones in development tools that most projects install, listed once here
// rather than in every project's file. The check of shipped dependencies never reads them, so a project that ships the
// flawed package still fails.
const SHARED_IGNORED_ADVISORIES: IgnoredAdvisory[] = ['GHSA-25qv-j4h4-x525', 'GHSA-8862-65x6-997w', 'GHSA-rx28-c24h-x234', 'GHSA-w7p6-25gg-jppr'].map((id) => ({
    id,
    reason: "'ws', pinned by Cloudflare's development tools, where the flaws can only crash or stall a local dev server",
    reviewBy: '2027-01-31'
}));

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Audit the project's dependencies for known security vulnerabilities. */
export async function auditDependencies(): Promise<void> {
    try {
        logOperationHeader('Audit Dependencies');

        // Users install these packages, so a vulnerability of any severity fails the audit, unless it is on the shipped
        // allow list. A development-only package ships nothing to users, so all its dependencies are checked as dev
        // tools below.
        const packageJSON = await readJSONFile<PackageJson>('package.json');
        const { advisories, shippedAdvisories } = await readIgnoredAdvisoryLists();
        if (DEVELOPMENT_ONLY_PACKAGE_NAMES.has(packageJSON.name ?? '')) {
            logStepHeader(`1️⃣  Shipped dependencies NOT checked: ${packageJSON.name ?? ''} is a development-only tool`);
        } else {
            const blockingCount = await countBlockingAdvisories('1️⃣  Check shipped dependencies for any vulnerability', ['--omit=dev'], shippedAdvisories, true);
            if (blockingCount > 0) throw new Error(`${String(blockingCount)} vulnerabilities found in shipped dependencies`);
        }

        // Dev tools run during publishing, where they could reach the publish credentials, so high and critical flaws
        // fail. Lesser ones often await an upstream fix, so they pass, as do the ignored advisories.
        const ignoredAdvisories = [...advisories, ...shippedAdvisories, ...SHARED_IGNORED_ADVISORIES];
        const blockingCount = await countBlockingAdvisories('2️⃣  Check all dependencies for high or critical vulnerabilities', [], ignoredAdvisories, false);
        if (blockingCount > 0) throw new Error(`${String(blockingCount)} high or critical vulnerabilities found`);

        logOperationSuccess('Dependencies audited');
    } catch (error) {
        console.error('❌  Error auditing dependencies', error);
        process.exit(1);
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

/** Runs 'npm audit', reports each advisory severe enough to fail it as ignored or blocking, and returns how many are
 *  blocking. */
async function countBlockingAdvisories(label: string, options: string[], ignoredAdvisories: IgnoredAdvisory[], isAnySeverityBlocking: boolean): Promise<number> {
    const report = JSON.parse(await spawnCommandForOutput(label, 'npm', ['audit', ...options, '--json'])) as AuditReport;
    if (report.error !== undefined) throw new Error(report.error.summary);

    const today = new Date().toISOString().slice(0, 10);
    let blockingCount = 0;
    for (const { name, severity, title, url } of listAdvisories(report)) {
        if (!isAnySeverityBlocking && !BLOCKING_SEVERITIES.has(severity)) continue;

        const id = url.slice(url.lastIndexOf('/') + 1); // npm names an advisory only by its URL, which ends in the id.
        const ignoredAdvisory = ignoredAdvisories.find((ignored) => ignored.id === id);
        if (ignoredAdvisory === undefined) {
            console.error(`❌  ${severity} '${name}': ${title} (${url})`);
            blockingCount++;
        } else if (ignoredAdvisory.reviewBy < today) {
            console.warn(`⚠️  Ignored ${id}, but its review date ${ignoredAdvisory.reviewBy} has passed: ${ignoredAdvisory.reason}`);
        } else {
            console.info(`ℹ️  Ignored ${id}: ${ignoredAdvisory.reason}`);
        }
    }
    return blockingCount;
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
