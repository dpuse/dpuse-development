// ── External Dependencies & Registrations
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── Local Framework
import { formatRustCode } from '@/actions/formatRustCode';
import { spawnCommand } from '@/utilities';
import { spawnedCommands } from '../support/projectCommands';
import { collectConsoleOutput, useTemporaryProject } from '../support/temporaryProject';

// ── Mocks ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// rustfmt is recorded rather than run.
vi.mock('@/utilities', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    spawnCommand: vi.fn(() => Promise.resolve())
}));

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const project = useTemporaryProject();

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

beforeEach(() => {
    vi.mocked(spawnCommand).mockClear().mockResolvedValue();
});

describe('formatRustCode', () => {
    it('formats every crate of the Rust workspace', async () => {
        await project.writeFiles({ 'rust/Cargo.toml': '[workspace]' });

        await formatRustCode();

        expect(spawnedCommands()).toEqual(['cargo fmt --manifest-path rust/Cargo.toml --all']);
        expect(collectConsoleOutput()).toContain('✅ Rust code formatted');
    });

    it('runs nothing in a project without Rust code', async () => {
        await formatRustCode();

        expect(spawnedCommands()).toEqual([]);
    });

    it('exits when the formatter fails', async () => {
        await project.writeFiles({ 'rust/Cargo.toml': '[workspace]' });
        vi.mocked(spawnCommand).mockRejectedValueOnce(new Error('format failed'));

        await expect(formatRustCode()).rejects.toThrow('process.exit(1)');
    });
});
