// ── Local Framework
import { logOperationHeader, logOperationSuccess, readTextFileOrNull, RUST_WORKSPACE_PATH, spawnCommand } from '@/utilities';

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Uses rustfmt to enforce formatting style rules on a project's Rust code. Apart from 'formatCode', so the Rust is only
 *  reformatted when asked for. */
export async function formatRustCode(): Promise<void> {
    try {
        logOperationHeader('Format Rust Code');

        if ((await readTextFileOrNull(RUST_WORKSPACE_PATH)) === null) {
            console.info('ℹ️  This project has no Rust code to format');
            return;
        }
        await spawnCommand('1️⃣  Format', 'cargo', ['fmt', '--manifest-path', RUST_WORKSPACE_PATH, '--all']);

        logOperationSuccess('Rust code formatted');
    } catch (error) {
        console.error('❌  Error formatting Rust code', error);
        process.exit(1);
    }
}
