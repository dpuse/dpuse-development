// ── External Dependencies & Registrations
import type { PackageJson } from 'type-fest';

// ── Local Framework
import { logOperationHeader, logOperationSuccess, readJSONFile, readTextFileOrNull, RUST_WORKSPACE_PATH, spawnCommand } from '@/utilities';

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Uses eslint to check the code for potential errors and enforces coding style rules, then type-checks the project.
 *  In a project with Rust code, then checks the Rust with Clippy. */
export async function lintCode(): Promise<void> {
    try {
        logOperationHeader('Lint Code');

        await spawnCommand('1️⃣  Lint', 'eslint', ['.']);

        // ESLint does not report TypeScript's own errors, and an editor only checks the files that are open, so errors in a
        // file nobody opens (often a test) go unseen without this step. A Vue project uses 'vue-tsc', which also checks
        // '.vue' files, with '--build' because its 'tsconfig.json' only lists the project's other tsconfig files.
        const packageJSON = await readJSONFile<PackageJson>('package.json');
        if (packageJSON.devDependencies?.['vue-tsc'] == null) {
            await spawnCommand('2️⃣  Type-check', 'tsc', ['--noEmit', '-p', 'tsconfig.json']);
        } else {
            await spawnCommand('2️⃣  Type-check', 'vue-tsc', ['--build']);
        }

        // Clippy is Rust's linter. Its warnings are shown without failing the run, as ESLint's are. '--locked' stops it
        // changing 'Cargo.lock', which only the dependency check updates.
        if ((await readTextFileOrNull(RUST_WORKSPACE_PATH)) !== null) {
            await spawnCommand('3️⃣  Lint Rust', 'cargo', ['clippy', '--manifest-path', RUST_WORKSPACE_PATH, '--workspace', '--all-targets', '--locked']);
        }

        logOperationSuccess('Code linted and type-checked');
    } catch (error) {
        console.error('❌  Error linting code', error);
        process.exit(1);
    }
}
