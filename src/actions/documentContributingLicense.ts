// ── External Dependencies & Registrations
import type { PackageJson } from 'type-fest';

// ── Local Framework
import {
    CONTRIBUTING_LICENSE_END_MARKER,
    CONTRIBUTING_LICENSE_START_MARKER,
    logOperationHeader,
    logOperationSuccess,
    logStepHeader,
    PROPRIETARY_LICENSE,
    readJSONFile,
    resolveOwnerAndRepository,
    writeReadmeSection
} from '@/utilities';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface LicenseModuleConfig {
    firstCreatedAt?: number | null;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const FIRST_COPYRIGHT_YEAR = 2027; // For a project whose config gives no date of its own. Each project's LICENSE gives the same year.

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Regenerates the README's Contributing and License sections. */
export async function documentContributingLicense(): Promise<void> {
    try {
        logOperationHeader('Document Contributing & License');

        const [packageJSON, configJSON] = await Promise.all([readJSONFile<PackageJson>('package.json'), readJSONFile<LicenseModuleConfig>('config.json')]);

        const { owner, repository } = resolveOwnerAndRepository(packageJSON, 'document contributing and license');
        const authorName = resolveAuthorName(packageJSON);
        const copyrightYear = resolveCopyrightYear(configJSON.firstCreatedAt);

        logStepHeader("1️⃣  Insert contributing and license content into 'README.md'");

        const content = buildContributingLicenseContent(owner, repository, authorName, copyrightYear, packageJSON.license === PROPRIETARY_LICENSE);
        await writeReadmeSection(content, CONTRIBUTING_LICENSE_START_MARKER, CONTRIBUTING_LICENSE_END_MARKER);

        logOperationSuccess('Contributing & license documented');
    } catch (error) {
        console.error('❌  Error documenting contributing and license', error);
        process.exit(1);
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function resolveAuthorName(packageJSON: PackageJson): string {
    const author = packageJSON.author;
    const authorString = typeof author === 'string' ? author : author?.name;
    if (authorString == null || authorString === '') throw new Error("package.json 'author' field is required to document contributing and license.");

    // Drop the first '<email>' and the spaces around it, keeping one space between what came before and after it, as in
    // npm's 'Name <email> (url)' form. Not a regex, as '\s*<' backtracks on long runs of spaces.
    const emailStart = authorString.indexOf('<');
    const emailEnd = emailStart === -1 ? -1 : authorString.indexOf('>', emailStart);
    return emailEnd === -1 ? authorString.trim() : [authorString.slice(0, emailStart).trim(), authorString.slice(emailEnd + 1).trim()].filter((part) => part !== '').join(' ');
}

function resolveCopyrightYear(firstCreatedAt: number | null | undefined): string {
    const currentYear = new Date().getFullYear();
    const startYear = firstCreatedAt == null ? FIRST_COPYRIGHT_YEAR : new Date(firstCreatedAt).getFullYear();
    return startYear === currentYear ? String(currentYear) : `${String(startYear)}-present`;
}

// A proprietary project, such as DPUse Engine or DPUse API, grants no MIT licence, so its License section says so. The
// licence decides, not 'private' in package.json, which only stops a package being published to npm.
function buildContributingLicenseContent(owner: string, repository: string, authorName: string, copyrightYear: string, isProprietary: boolean): string {
    const repositoryURL = `https://github.com/${owner}/${repository}`;
    const licenseText = isProprietary
        ? `This project is proprietary. Its source is not published, and no licence is granted to use, modify or distribute it.\n\n© ${copyrightYear} ${authorName}`
        : `This project is licensed under the MIT License, permitting free use, modification, and distribution.\n\n[MIT](./LICENSE) © ${copyrightYear} ${authorName}`;

    return `## Contributing

This repository is maintained solely by its owner and does not, at present, accept external contributions.

For security vulnerabilities, see [Reporting Vulnerabilities](#reporting-vulnerabilities). For bugs, inconsistencies, or other feedback, [open a GitHub issue](${repositoryURL}/issues) — feedback is read, but responses and fixes are at the maintainer's discretion.

## License

${licenseText}`;
}
