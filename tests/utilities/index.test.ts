// ── External Dependencies & Registrations
import { promises as fs } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ── Local Framework
import {
    clearDirectory,
    execCommand,
    extractOperationsFromSource,
    getModuleTypeConfig,
    readTextFileOrNull,
    resolveOwnerAndRepository,
    resolveSampleDataContentType,
    spawnCommand,
    spawnCommandForOutput,
    spawnCommandToFile,
    writeJSONFile,
    writeReadmeSection
} from '@/utilities';
import { collectConsoleOutput, useTemporaryProject } from '../support/temporaryProject';

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const project = useTemporaryProject();

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('resolveOwnerAndRepository', () => {
    it.each([
        ['git+https://github.com/dpuse/dpuse-shared.git', 'dpuse', 'dpuse-shared'],
        ['https://github.com/dpuse/dpuse-shared', 'dpuse', 'dpuse-shared'],
        ['git@github.com:dpuse/dpuse-shared.git', 'dpuse', 'dpuse-shared']
    ])("reads the owner and repo from '%s'", (url, owner, repository) => {
        expect(resolveOwnerAndRepository({ repository: { type: 'git', url } }, 'test')).toEqual({ owner, repository });
        expect(resolveOwnerAndRepository({ repository: url }, 'test')).toEqual({ owner, repository });
    });

    it('names the purpose when the repository is missing', () => {
        expect(() => resolveOwnerAndRepository({}, 'document opening')).toThrow("package.json 'repository' field is required to document opening.");
        expect(() => resolveOwnerAndRepository({ repository: '' }, 'test')).toThrow('is required to test');
    });

    it('rejects a repository that is not on GitHub', () => {
        expect(() => resolveOwnerAndRepository({ repository: 'https://gitlab.com/dpuse/dpuse-shared' }, 'test')).toThrow(
            "Unable to parse GitHub owner/repo from 'https://gitlab.com/dpuse/dpuse-shared'."
        );
    });
});

describe('getModuleTypeConfig', () => {
    it.each([
        ['dpuse-connector-dropbox', 'connector', 'dpuse'],
        ['dpuse-reader-shared', 'tool', 'npm'],
        ['dpuse-shared', 'shared', 'npm'],
        ['dpuse-tool-d3-visualiser', 'tool', 'dpuse'],
        ['eslint-config-dpuse', 'eslint', 'npm'],
        ['github', 'github', 'github']
    ])("finds the module type for '%s' by its prefix", (id, typeId, publishedTo) => {
        expect(getModuleTypeConfig(id)).toMatchObject({ typeId, publishedTo });
    });

    it('rejects an identifier with no known prefix', () => {
        expect(() => getModuleTypeConfig('unknown-module')).toThrow("Failed to locate module type configuration for identifier 'unknown-module'.");
    });
});

describe('extractOperationsFromSource', () => {
    it('lists public method names, leaving out the constructor and private methods', async () => {
        const source = `
            export default class Connector {
                constructor() {}
                listNodes(): void {}
                async retrieveRecords(options: { limit: number }): Promise<void> { const inner = { nested() {} }; }
                private helper(): void {}
            }
        `;
        expect(await extractOperationsFromSource(source)).toEqual(['listNodes', 'retrieveRecords']);
    });

    it('finds methods in every class in the source', async () => {
        expect(await extractOperationsFromSource('class A { one() {} }\nclass B { two() {} }')).toEqual(['one', 'two']);
    });

    it('lists nothing when there are no classes', async () => {
        expect(await extractOperationsFromSource('export const value = 1;')).toEqual([]);
    });
});

describe('execCommand', () => {
    it('logs what the command writes to standard output and standard error', async () => {
        await execCommand('1️⃣  Run', 'node', ['-e', "console.log('out'); console.error('err')"]);
        expect(collectConsoleOutput()).toContain('1️⃣  Run - exec(node -e');
        expect(console.log).toHaveBeenCalledWith('out');
        expect(console.error).toHaveBeenCalledWith('err');
    });

    it('rejects when the command fails', async () => {
        await expect(execCommand(undefined, 'node', ['-e', 'process.exit(3)'])).rejects.toThrow();
    });

    it('takes more output than the 1 MB Node allows a command by default', async () => {
        await expect(execCommand(undefined, 'node', ['-e', "process.stdout.write('x'.repeat(3 * 1024 * 1024))"])).resolves.toBeUndefined();
        expect(console.log).toHaveBeenCalledWith('x'.repeat(3 * 1024 * 1024));
    });
});

describe('spawnCommand', () => {
    it('resolves when the command succeeds', async () => {
        await expect(spawnCommand('1️⃣  Run', 'node', ['-e', '0'])).resolves.toBeUndefined();
    });

    it('rejects with the exit code when the command fails', async () => {
        await expect(spawnCommand('1️⃣  Run', 'node', ['-e', 'process.exit(2)'])).rejects.toThrow('node exited with code 2');
    });

    it('resolves despite a failure when errors are ignored', async () => {
        await expect(spawnCommand('1️⃣  Run', 'node', ['-e', 'process.exit(2)'], true)).resolves.toBeUndefined();
    });

    it('rejects when the command cannot be started', async () => {
        await expect(spawnCommand('1️⃣  Run', 'no-such-command-dpuse', [])).rejects.toThrow('ENOENT');
    });
});

describe('spawnCommandForOutput', () => {
    it('resolves with standard output, even when the command exits with an error', async () => {
        expect(await spawnCommandForOutput('1️⃣  Run', 'node', ['-e', "process.stdout.write('report'); process.exit(1)"])).toBe('report');
    });

    it('rejects when the command cannot be started', async () => {
        await expect(spawnCommandForOutput('1️⃣  Run', 'no-such-command-dpuse', [])).rejects.toThrow('ENOENT');
    });
});

describe('spawnCommandToFile', () => {
    it('writes standard output to the file, creating its folder', async () => {
        await spawnCommandToFile('1️⃣  Run', 'node', ['-e', "process.stdout.write('report')"], 'reports/nested/output.txt');
        expect(await project.readFile('reports/nested/output.txt')).toBe('report');
    });

    it('rejects when the command cannot be started', async () => {
        await expect(spawnCommandToFile('1️⃣  Run', 'no-such-command-dpuse', [], 'output.txt')).rejects.toThrow('ENOENT');
    });

    it('rejects with the exit code when the command fails', async () => {
        await expect(spawnCommandToFile('1️⃣  Run', 'node', ['-e', 'process.exit(4)'], 'output.txt')).rejects.toThrow('node exited with code 4');
        expect(await readTextFileOrNull('output.txt')).toBeNull();
    });

    it('still writes the output when errors are ignored', async () => {
        await spawnCommandToFile('1️⃣  Run', 'node', ['-e', "process.stdout.write('partial'); process.exit(1)"], 'output.txt', true);
        expect(await project.readFile('output.txt')).toBe('partial');
    });
});

describe('file helpers', () => {
    it('answers null for a missing file', async () => {
        expect(await readTextFileOrNull('missing.txt')).toBeNull();
    });

    it('rethrows errors other than a missing file', async () => {
        await fs.mkdir('folder');
        await expect(readTextFileOrNull('folder')).rejects.toThrow();
    });

    it('clears everything inside a folder but keeps the folder', async () => {
        await project.writeFiles({ 'licenses/downloads/a.txt': 'a', 'licenses/downloads/nested/b.txt': 'b' });
        await clearDirectory('1️⃣  Clear', 'licenses/downloads');
        expect(await fs.readdir('licenses/downloads')).toEqual([]);
    });

    it('treats a missing folder as already clear', async () => {
        await expect(clearDirectory(undefined, 'missing')).resolves.toBeUndefined();
    });

    it('writes JSON indented by four spaces, ending with a newline', async () => {
        await writeJSONFile('config.json', { id: 'dpuse-shared' });
        expect(await project.readFile('config.json')).toBe('{\n    "id": "dpuse-shared"\n}\n');
    });

    it('replaces only the text between the README markers', async () => {
        await project.writeFiles({ 'README.md': 'Before\n<!-- A_START -->\nold\n<!-- A_END -->\nAfter\n' });
        await writeReadmeSection('  new  ', '<!-- A_START -->', '<!-- A_END -->');
        expect(await project.readFile('README.md')).toBe('Before\n<!-- A_START -->\n\nnew\n\n<!-- A_END -->\nAfter\n');
    });

    it('rejects a README without the markers', async () => {
        await project.writeFiles({ 'README.md': 'No markers' });
        await expect(writeReadmeSection('new', '<!-- A_START -->', '<!-- A_END -->')).rejects.toThrow('Markers <!-- A_START -->-<!-- A_END --> not found in content.');
    });
});

describe('resolveSampleDataContentType', () => {
    it('looks up the content type from the extension, ignoring its case', () => {
        expect(resolveSampleDataContentType('fileStore/a.csv')).toBe('text/csv');
        expect(resolveSampleDataContentType('fileStore/nested/REPORT.XLSX')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    });

    it('treats a licence as text', () => {
        expect(resolveSampleDataContentType('fileStore/chardet/LICENSE')).toBe('text/plain');
        expect(collectConsoleOutput()).toBe('');
    });

    it('treats a file the table does not cover as raw bytes, and warns so its extension can be added', () => {
        expect(resolveSampleDataContentType('fileStore/report.pdf')).toBe('application/octet-stream');
        expect(resolveSampleDataContentType('fileStore/chardet/koi8r')).toBe('application/octet-stream');
        expect(collectConsoleOutput()).toContain("No content type for 'fileStore/report.pdf'");
        expect(collectConsoleOutput()).toContain("No content type for 'fileStore/chardet/koi8r'");
    });
});
