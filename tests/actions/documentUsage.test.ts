// ── External Dependencies & Registrations
import { describe, expect, it } from 'vitest';

// ── Local Framework
import { documentUsage } from '@/actions/documentUsage';
import { buildReadme, useTemporaryProject } from '../support/temporaryProject';

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const project = useTemporaryProject();

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('documentUsage', () => {
    it('describes an uploaded module, with clone steps and required versions', async () => {
        await writeProject('dpuse-connector-dropbox', { name: '@dpuse/dpuse-connector-dropbox' });

        await documentUsage();

        const readme = await project.readFile('README.md');
        expect(readme).toContain('This connector is automatically uploaded to the DPUse Engine cloud');
        expect(readme).toContain('building a new, similar connector, though there is currently no process to accept third-party connectors');
        expect(readme).toContain('git clone https://github.com/dpuse/dpuse-connector-dropbox.git\ncd dpuse-connector-dropbox\nnpm install');
        expect(readme).toContain(
            '_Requires [Node.js](https://nodejs.org/) 24 or later, [npm](https://www.npmjs.com/) 12 or later, and [TypeScript](https://www.typescriptlang.org/) 6.0.3 or a later 6.0 release. Later versions, including TypeScript 7, are not supported yet._'
        );
    });

    it('describes a tool as an uploaded module, with no npm install command', async () => {
        await writeProject('dpuse-tool-file-previewer', { name: '@dpuse/dpuse-tool-file-previewer' });

        await documentUsage();

        const readme = await project.readFile('README.md');
        expect(readme).toContain('This tool is automatically uploaded to the DPUse Engine cloud');
        expect(readme).not.toContain('npm install @dpuse/dpuse-tool-file-previewer');
    });

    it('describes an npm package with its install command', async () => {
        await writeProject('dpuse-shared', { name: '@dpuse/dpuse-shared' });

        await documentUsage();

        const readme = await project.readFile('README.md');
        expect(readme).toContain('This [package](https://www.npmjs.com/package/@dpuse/dpuse-shared) is available on [npm](https://www.npmjs.com/).');
        expect(readme).toContain('```bash\nnpm install @dpuse/dpuse-shared\n```');
        expect(readme).toContain('_Requires [Node.js](https://nodejs.org/) 24 or later, [npm](https://www.npmjs.com/) 12 or later._');
        expect(readme).toContain(
            '_Working on the source also requires [TypeScript](https://www.typescriptlang.org/) 6.0.3 or a later 6.0 release. Later versions, including TypeScript 7, are not supported yet._'
        );
        expect(readme).not.toContain('[!WARNING]');
    });

    it('installs an internal npm package as a development dependency, with its peer dependencies', async () => {
        await writeProject('eslint-config-dpuse', { name: '@dpuse/eslint-config-dpuse', peerDependencies: { eslint: '^10.15.0' } });

        await documentUsage();

        const readme = await project.readFile('README.md');
        expect(readme).toContain('```bash\nnpm install -D @dpuse/eslint-config-dpuse eslint\n```');
        expect(readme).toContain(
            '_Requires [Node.js](https://nodejs.org/) 24 or later, [npm](https://www.npmjs.com/) 12 or later, and `eslint` 10.15.0 or later as a peer dependency._'
        );
    });

    it('names every peer dependency', async () => {
        await writeProject('dpuse-shared', { name: '@dpuse/dpuse-shared', peerDependencies: { eslint: '^10.15.0', typescript: '^6.0.3' } });

        await documentUsage();

        const readme = await project.readFile('README.md');
        expect(readme).toContain('npm install @dpuse/dpuse-shared eslint typescript\n');
        expect(readme).toContain(', and `eslint` 10.15.0 or later, `typescript` 6.0.3 or later as peer dependencies._');
    });

    it('warns that internal npm packages are not for general use', async () => {
        await writeProject('eslint-config-dpuse', { name: '@dpuse/eslint-config-dpuse' });

        await documentUsage();

        const readme = await project.readFile('README.md');
        expect(readme).toContain('> [!WARNING]\n> Built for DPUse projects and their conventions.');
        expect(readme).toContain('it may change without notice to suit DPUse.\n\nTo work on the source instead, clone this repository.');
    });

    it('uses the general wording for modules that are neither uploaded nor on npm', async () => {
        await writeProject('dpuse-app', { name: '@dpuse/dpuse-app' });

        await documentUsage();

        expect(await project.readFile('README.md')).toContain('You may view or clone this repository for your own purposes.');
    });

    it('says each repository is managed with the actions dpuse-development provides', async () => {
        await writeProject('dpuse-shared', { name: '@dpuse/dpuse-shared' });
        await documentUsage();
        expect(await project.readFile('README.md')).toContain(
            'This repository is managed using the common set of actions provided by [@dpuse/dpuse-development](https://github.com/dpuse/dpuse-development). See the `scripts` block in [package.json](https://github.com/dpuse/dpuse-shared/blob/main/package.json) for details.'
        );

        await writeProject('dpuse-development', { name: '@dpuse/dpuse-development' });
        await documentUsage();
        expect(await project.readFile('README.md')).toContain(
            'This repository is managed using the actions it implements. See the `scripts` block in [package.json](https://github.com/dpuse/dpuse-development/blob/main/package.json) for details.'
        );
    });

    it('ends with the release status, giving version advice only for an npm package', async () => {
        await writeProject('dpuse-shared', { name: '@dpuse/dpuse-shared' });
        await documentUsage();
        const packageReadme = await project.readFile('README.md');
        expect(packageReadme).toContain(
            '### Release Status\n\nDPUse is a new product, and this package is a release candidate: complete and in use across DPUse, but not yet at its first stable release.\n\nThe last number of the version increases with every push to GitHub, whether or not that push is released'
        );
        expect(packageReadme).toContain('[Semantic Versioning](https://semver.org)');
        expect(packageReadme).toContain('Every release is listed on the [Releases](https://github.com/dpuse/dpuse-shared/releases) page.\n\n<!-- USAGE_END -->');

        await writeProject('dpuse-connector-dropbox', { name: '@dpuse/dpuse-connector-dropbox' });
        await documentUsage();
        const connectorReadme = await project.readFile('README.md');
        expect(connectorReadme).toContain(
            'this connector is a release candidate: complete and in use across DPUse, but not yet at its first stable release.\n\nEvery release is listed on the [Releases](https://github.com/dpuse/dpuse-connector-dropbox/releases) page.'
        );
        expect(connectorReadme).not.toContain('Semantic Versioning');

        await writeProject('dpuse-app', { name: '@dpuse/dpuse-app' });
        await documentUsage();
        expect(await project.readFile('README.md')).toContain('this project is a release candidate');
    });

    it.each([
        ['repository is missing', { repository: undefined }, "package.json 'repository' field is required to document usage."],
        ['node version is missing', { engines: { npm: '>=12' } }, 'package.json version range is required to document usage.'],
        ['version cannot be read', { engines: { node: 'latest', npm: '>=12' } }, "Unable to parse version from 'latest'."],
        ['npm package has no name', { name: undefined }, "package.json 'name' field is required to document usage."]
    ])('exits when the %s', async (_case, packageJSON, message) => {
        await writeProject('dpuse-shared', packageJSON);

        await expect(documentUsage()).rejects.toThrow('process.exit(1)');
        expect(console.error).toHaveBeenCalledWith('❌  Error documenting usage', new Error(message));
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

async function writeProject(id: string, packageJSON: object): Promise<void> {
    await project.writeFiles({
        'config.json': JSON.stringify({ id }),
        'package.json': JSON.stringify({
            repository: { type: 'git', url: `git+https://github.com/dpuse/${id}.git` },
            engines: { node: '>=24', npm: '>=12' },
            devDependencies: { typescript: '^6.0.3' },
            ...packageJSON
        }),
        'README.md': buildReadme('USAGE')
    });
}
