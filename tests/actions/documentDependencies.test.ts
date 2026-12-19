// ── External Dependencies & Registrations
import { promises as fs } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Local Framework
import { documentDependencies } from '@/actions/documentDependencies';
import { buildReadme, useTemporaryProject } from '../support/temporaryProject';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** An installed package as a test describes it, keyed by 'name@version' in the bill of materials fixture. */
interface PackageFixture {
    licenses?: string; // An SPDX identifier or expression, or any other name a package declares.
    repository?: string; // As package.json gives it, such as 'git+https://github.com/example/old.git'.
    author?: string;
    licenseText?: string;
    path?: string;
    nested?: Record<string, PackageFixture>; // The package's own copies of its dependencies.
}

// ── Mocks ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// CycloneDX and 'npm ls' write the two files the README is built from, so the mock writes fixtures instead.
const bom = vi.hoisted((): { packages: Record<string, PackageFixture>; arguments: string[] } => ({ packages: {}, arguments: [] }));
const licenseTree = vi.hoisted((): { tree: object } => ({ tree: {} }));
vi.mock('@/utilities', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    spawnCommandToFile: vi.fn(async (_label: string, command: string, arguments_: string[], outputPath: string) => {
        if (command === 'cyclonedx-npm') bom.arguments = arguments_;
        const content = command === 'cyclonedx-npm' ? { components: buildComponents(bom.packages) } : licenseTree.tree;
        await fs.mkdir('licenses', { recursive: true });
        await fs.writeFile(outputPath, JSON.stringify(content), 'utf-8');
    })
}));

// Listing Rust crates runs Cargo and is tested on its own; here it returns whatever crates a test sets.
const rustCrates = vi.hoisted((): { result: unknown } => ({ result: null }));
vi.mock('@/utilities/rustCrates', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    documentRustCrates: vi.fn(() => Promise.resolve(rustCrates.result))
}));

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const project = useTemporaryProject();

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('documentDependencies', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-09-15T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('leaves development-only packages out, with a warning in their place', async () => {
        await project.writeFiles({ 'package.json': buildPackageJSON({ name: '@dpuse/dpuse-development' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });

        await documentDependencies();

        const readme = await project.readFile('README.md');
        expect(readme).toContain('## Dependency Licenses');
        expect(readme).toContain('@dpuse/dpuse-development is a development-only tool and is never part of a production release.');
    });

    it('leaves out packages the project does not ship, such as an optional peer used only in development', async () => {
        await project.writeFiles({
            'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }),
            'package-lock.json': JSON.stringify({
                packages: {
                    '': { name: '@dpuse/dpuse-shared', dependencies: { valibot: '^1.5.0' }, devDependencies: { vitest: '^5.0.0', 'shared-both-ways': '^1.0.0' } },
                    'node_modules/valibot': {
                        version: '1.5.0',
                        dependencies: { 'shared-both-ways': '^1.0.0' },
                        peerDependencies: { typescript: '>=5' },
                        peerDependenciesMeta: { typescript: { optional: true } }
                    },
                    'node_modules/typescript': { version: '6.0.3', devOptional: true },
                    'node_modules/vitest': { version: '5.0.2', dev: true },
                    'node_modules/shared-both-ways': { version: '1.0.0', dev: true },
                    'node_modules/valibot/node_modules/shared-both-ways': { version: '1.0.0' }
                }
            }),
            'README.md': buildReadme('DEPENDENCY_LICENSES')
        });
        bom.packages = {
            'valibot@1.5.0': { licenses: 'MIT' },
            'typescript@6.0.3': { licenses: 'Apache-2.0' },
            'vitest@5.0.2': { licenses: 'MIT' },
            'shared-both-ways@1.0.0': { licenses: 'MIT' }
        };
        licenseTree.tree = { dependencies: { valibot: { version: '1.5.0', dependencies: { typescript: { version: '6.0.3' } } } } };
        stubRegistry({});

        await documentDependencies();

        expect(await listCheckedKeys()).toEqual(['shared-both-ways@1.0.0', 'valibot@1.5.0']);
        const readme = await project.readFile('README.md');
        expect(readme).toContain('- **[valibot](https://www.npmjs.com/package/valibot)** 1.5.0');
        expect(readme).not.toContain('typescript');
    });

    it('leaves out a package npm marks only as optional when it is reached only through a development tool', async () => {
        // npm marks lightningcss's platform binary under Vite as 'optional' rather than 'devOptional', although Vite is a
        // development tool reached from the project only through vue-router's optional peer.
        await project.writeFiles({
            'package.json': buildPackageJSON({ name: 'dpuse-app' }),
            'package-lock.json': JSON.stringify({
                packages: {
                    '': { name: 'dpuse-app', dependencies: { 'vue-router': '^5.0.0' }, devDependencies: { vite: '^8.0.0' } },
                    'node_modules/vue-router': { version: '5.3.1', peerDependencies: { vite: '^8.0.0' }, peerDependenciesMeta: { vite: { optional: true } } },
                    'node_modules/vite': { version: '8.3.2', devOptional: true, dependencies: { lightningcss: '^1.33.0' } },
                    'node_modules/vite/node_modules/lightningcss': { version: '1.33.0', devOptional: true, optionalDependencies: { 'lightningcss-darwin-arm64': '1.33.0' } },
                    'node_modules/vite/node_modules/lightningcss-darwin-arm64': { version: '1.33.0', optional: true }
                }
            }),
            'README.md': buildReadme('DEPENDENCY_LICENSES')
        });
        bom.packages = {
            'vue-router@5.3.1': { licenses: 'MIT' },
            'vite@8.3.2': { licenses: 'MIT' },
            'lightningcss@1.33.0': { licenses: 'MPL-2.0' },
            'lightningcss-darwin-arm64@1.33.0': { licenses: 'MPL-2.0' }
        };
        licenseTree.tree = { dependencies: { 'vue-router': { version: '5.3.1' } } };
        stubRegistry({});

        await documentDependencies();

        expect(await listCheckedKeys()).toEqual(['vue-router@5.3.1']);
    });

    it('keeps a required peer, which ships with the package that needs it', async () => {
        await project.writeFiles({
            'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }),
            'package-lock.json': JSON.stringify({
                packages: {
                    '': { name: '@dpuse/dpuse-shared', dependencies: { plugin: '^1.0.0' } },
                    'node_modules/plugin': { version: '1.0.0', peerDependencies: { host: '^2.0.0' } },
                    'node_modules/host': { version: '2.0.0', peer: true }
                }
            }),
            'README.md': buildReadme('DEPENDENCY_LICENSES')
        });
        bom.packages = { 'plugin@1.0.0': { licenses: 'MIT' }, 'host@2.0.0': { licenses: 'MIT' } };
        licenseTree.tree = { dependencies: { plugin: { version: '1.0.0' } } };
        stubRegistry({});

        await documentDependencies();

        expect(await listCheckedKeys()).toEqual(['host@2.0.0', 'plugin@1.0.0']);
    });

    it('leaves out of the tree optional peers that are not installed, which npm lists with no version', async () => {
        await project.writeFiles({ 'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });
        bom.packages = { 'valibot@1.5.0': { licenses: 'MIT' } };
        licenseTree.tree = { dependencies: { valibot: { version: '1.5.0', dependencies: { '@opentelemetry/api': {} } } } };
        stubRegistry({});

        await documentDependencies();

        const readme = await project.readFile('README.md');
        expect(readme).toContain('- **[valibot](https://www.npmjs.com/package/valibot)** 1.5.0');
        expect(readme).not.toContain('@opentelemetry/api');
    });

    describe('with a build record', () => {
        // The app ships vue-router and an icon set listed for development; Vite and vue-router's build tools do not ship.
        const lockFile = JSON.stringify({
            packages: {
                '': { name: 'dpuse-app', dependencies: { 'vue-router': '^5.0.0' }, devDependencies: { '@lucide/vue': '^1.0.0', vite: '^8.0.0' } },
                'node_modules/vue-router': { version: '5.3.1', dependencies: { chokidar: '^5.0.0' } },
                'node_modules/chokidar': { version: '5.0.0' },
                'node_modules/@lucide/vue': { version: '1.49.0', dev: true },
                'node_modules/vite': { version: '8.3.2', dev: true }
            }
        });

        it('checks exactly the packages the build recorded, including one listed for development, in one table', async () => {
            await project.writeFiles({
                'package.json': buildPackageJSON({ name: 'dpuse-app' }),
                'package-lock.json': lockFile,
                'bundle-analysis-reports/shipped-packages.json': JSON.stringify({ packages: ['@lucide/vue@1.49.0', 'vue-router@5.3.1'], external: [] }),
                'README.md': buildReadme('DEPENDENCY_LICENSES')
            });
            bom.packages = {
                'vue-router@5.3.1': { licenses: 'MIT' },
                '@lucide/vue@1.49.0': { licenses: 'ISC' },
                'chokidar@5.0.0': { licenses: 'MIT' },
                'vite@8.3.2': { licenses: 'MIT' }
            };
            licenseTree.tree = {};
            stubRegistry({ 'vue-router': { latest: '5.3.1', time: { '5.3.1': '2026-09-01T00:00:00Z' } } });

            await documentDependencies('ISC;MIT');

            expect(await listCheckedKeys()).toEqual(['@lucide/vue@1.49.0', 'vue-router@5.3.1']);
            expect(bom.arguments).not.toContain('--omit'); // The whole installed tree, as a shipped package may be listed for development.
            const readme = await project.readFile('README.md');
            expect(readme).toContain("every package whose code, styles or assets are included in this project's build");
            expect(readme).toContain('|Dependency|Version|License(s)|Document|');
            expect(readme).toContain('|[@lucide/vue](https://www.npmjs.com/package/@lucide/vue)|1.49.0|');
            expect(readme).toContain('|[vue-router](https://www.npmjs.com/package/vue-router)|5.3.1|MIT|');
        });

        it('lists in the tree only what ships, putting what ships beneath a package that does not in its place', async () => {
            await project.writeFiles({
                'package.json': buildPackageJSON({ name: 'dpuse-app', dependencies: { vue: '^3.5.0' }, devDependencies: { '@vitejs/plugin-vue': '^6.0.0' } }),
                'package-lock.json': JSON.stringify({
                    packages: {
                        '': { name: 'dpuse-app', dependencies: { vue: '^3.5.0' }, devDependencies: { '@vitejs/plugin-vue': '^6.0.0' } },
                        'node_modules/vue': { version: '3.5.43', dependencies: { '@vue/runtime-dom': '3.5.43', '@vue/compiler-dom': '3.5.43' } },
                        'node_modules/@vue/runtime-dom': { version: '3.5.43', dependencies: { '@vue/shared': '3.5.43' } },
                        'node_modules/@vue/compiler-dom': { version: '3.5.43', dependencies: { '@vue/shared': '3.5.43' } },
                        'node_modules/@vue/shared': { version: '3.5.43' },
                        'node_modules/@vitejs/plugin-vue': { version: '6.0.1', dev: true }
                    }
                }),
                'bundle-analysis-reports/shipped-packages.json': JSON.stringify({ packages: ['@vue/runtime-dom@3.5.43', '@vue/shared@3.5.43'], external: [] }),
                'README.md': buildReadme('DEPENDENCY_LICENSES')
            });
            bom.packages = { '@vue/runtime-dom@3.5.43': { licenses: 'MIT' }, '@vue/shared@3.5.43': { licenses: 'MIT' } };
            // npm lists the development tool first; the production dependency is still walked first.
            licenseTree.tree = {
                dependencies: {
                    '@vitejs/plugin-vue': { version: '6.0.1', dependencies: { '@vue/shared': { version: '3.5.43' } } },
                    vue: {
                        version: '3.5.43',
                        dependencies: {
                            '@vue/compiler-dom': { version: '3.5.43', dependencies: { '@vue/shared': { version: '3.5.43' } } },
                            '@vue/runtime-dom': { version: '3.5.43', dependencies: { '@vue/shared': { version: '3.5.43' } } }
                        }
                    }
                }
            };
            stubRegistry({});

            await documentDependencies();

            const readme = await project.readFile('README.md');
            expect(readme).toContain('### Dependency Tree');
            expect(readme).toContain(
                [
                    '- **[@vue/shared](https://www.npmjs.com/package/@vue/shared)** 3.5.43',
                    '- **[@vue/runtime-dom](https://www.npmjs.com/package/@vue/runtime-dom)** 3.5.43',
                    '  - **[@vue/shared](https://www.npmjs.com/package/@vue/shared)** 3.5.43\n'
                ].join('\n')
            );
            expect(readme).not.toContain('- **vue**');
            expect(readme).not.toContain('plugin-vue');
            expect(readme).not.toContain('compiler-dom');
        });

        it('lists a package once beneath a parent that reaches it both directly and through a package that does not ship', async () => {
            await project.writeFiles({
                'package.json': buildPackageJSON({ name: 'dpuse-connector', dependencies: { 'apache-arrow': '17.0.0' } }),
                'package-lock.json': JSON.stringify({
                    packages: {
                        '': { name: 'dpuse-connector', dependencies: { 'apache-arrow': '17.0.0' } },
                        'node_modules/apache-arrow': { version: '17.0.0', dependencies: { '@swc/helpers': '^0.5.0', tslib: '^2.8.0' } },
                        'node_modules/@swc/helpers': { version: '0.5.23', dependencies: { tslib: '^2.8.0' } },
                        'node_modules/tslib': { version: '2.8.1' }
                    }
                }),
                'bundle-analysis-reports/shipped-packages.json': JSON.stringify({ packages: ['apache-arrow@17.0.0', 'tslib@2.8.1'], external: [] }),
                'README.md': buildReadme('DEPENDENCY_LICENSES')
            });
            bom.packages = { 'apache-arrow@17.0.0': { licenses: 'Apache-2.0' }, 'tslib@2.8.1': { licenses: '0BSD' } };
            // npm lists the package that does not ship first, so 'tslib' is met through it before it is met directly.
            licenseTree.tree = {
                dependencies: {
                    'apache-arrow': {
                        version: '17.0.0',
                        dependencies: { '@swc/helpers': { version: '0.5.23', dependencies: { tslib: { version: '2.8.1' } } }, tslib: { version: '2.8.1' } }
                    }
                }
            };
            stubRegistry({});

            await documentDependencies('0BSD;Apache-2.0');

            const readme = await project.readFile('README.md');
            expect(readme).toContain('- **[apache-arrow](https://www.npmjs.com/package/apache-arrow)** 17.0.0\n  - **[tslib](https://www.npmjs.com/package/tslib)** 2.8.1\n');
            expect(readme.match(/- \*\*\[tslib\]/g)).toHaveLength(1);
        });

        it('adds the Rust crates compiled into the WebAssembly to the table and the tree, under the project’s own crate', async () => {
            await project.writeFiles({
                'package.json': buildPackageJSON({ name: 'dpuse-app' }),
                'package-lock.json': lockFile,
                'bundle-analysis-reports/shipped-packages.json': JSON.stringify({ packages: ['vue-router@5.3.1'], external: [] }),
                'README.md': buildReadme('DEPENDENCY_LICENSES')
            });
            bom.packages = { 'vue-router@5.3.1': { licenses: 'MIT' } };
            licenseTree.tree = {};
            rustCrates.result = {
                crates: [
                    {
                        name: 'csv-core',
                        version: '0.1.13',
                        licenseExpression: 'Unlicense/MIT',
                        repository: 'https://github.com/BurntSushi/rust-csv',
                        licenseFiles: [
                            { label: 'LICENSE-MIT', path: 'downloads/csv-core@0.1.13-LICENSE-MIT' },
                            { label: 'UNLICENSE', path: 'downloads/csv-core@0.1.13-UNLICENSE' }
                        ],
                        publishedDate: '2026-09-01T00:00:00Z',
                        latestVersion: '0.1.13',
                        latestPublishedDate: ''
                    }
                ],
                treeItems: [
                    { name: 'example-core', version: '0.1.0', depth: 0, isOwn: true },
                    { name: 'csv-core', version: '0.1.13', depth: 1, isOwn: false }
                ]
            };
            stubRegistry({});

            await documentDependencies('MIT');
            rustCrates.result = null;

            const readme = await project.readFile('README.md');
            expect(readme).toContain('It also lists every Rust crate compiled into its WebAssembly');
            expect(readme).toContain('|Type|Dependency|Version|License(s)|Document|');
            const javaScriptRow = readme.indexOf('|JavaScript|[vue-router](https://www.npmjs.com/package/vue-router)|5.3.1|MIT|');
            const rustRow = readme.indexOf(
                '|Rust|[csv-core](https://github.com/BurntSushi/rust-csv)|0.1.13|Unlicense/MIT|[LICENSE-MIT](https://github.com/dpuse/dpuse-app/blob/main/licenses/downloads/csv-core@0.1.13-LICENSE-MIT) [UNLICENSE](https://github.com/dpuse/dpuse-app/blob/main/licenses/downloads/csv-core@0.1.13-UNLICENSE)|'
            );
            expect(javaScriptRow).toBeGreaterThan(-1);
            expect(rustRow).toBeGreaterThan(javaScriptRow); // The JavaScript packages come first, although 'csv-core' sorts before 'vue-router'.
            expect(readme).toContain('#### JavaScript\n\nNone.'); // This test's npm tree is empty.
            expect(readme).toContain(
                "#### Rust\n\n- **example-core** 0.1.0 — this project's Rust code, compiled into its WebAssembly\n  - **[csv-core](https://github.com/BurntSushi/rust-csv)** 0.1.13 — this month: 2026-09-01"
            );
        });

        it('includes a package the build leaves to be installed by name, with what that package brings', async () => {
            await project.writeFiles({
                'package.json': buildPackageJSON({ name: 'dpuse-app' }),
                'package-lock.json': lockFile,
                'bundle-analysis-reports/shipped-packages.json': JSON.stringify({ packages: [], external: ['vue-router'] }),
                'README.md': buildReadme('DEPENDENCY_LICENSES')
            });
            bom.packages = {
                'vue-router@5.3.1': { licenses: 'MIT' },
                '@lucide/vue@1.49.0': { licenses: 'ISC' },
                'chokidar@5.0.0': { licenses: 'MIT' },
                'vite@8.3.2': { licenses: 'MIT' }
            };
            stubRegistry({});

            await documentDependencies();

            expect(await listCheckedKeys()).toEqual(['chokidar@5.0.0', 'vue-router@5.3.1']);
        });

        it('warns of a recorded package that is not installed, as its licence cannot be checked', async () => {
            await project.writeFiles({
                'package.json': buildPackageJSON({ name: 'dpuse-app' }),
                'package-lock.json': lockFile,
                'bundle-analysis-reports/shipped-packages.json': JSON.stringify({ packages: ['vue-router@5.3.1', 'gone@1.0.0'], external: [] }),
                'README.md': buildReadme('DEPENDENCY_LICENSES')
            });
            bom.packages = { 'vue-router@5.3.1': { licenses: 'MIT' } };
            stubRegistry({});

            await documentDependencies();

            expect(console.warn).toHaveBeenCalledWith('⚠️   Not installed, so not checked; rebuild to refresh the record: gone@1.0.0');
        });
    });

    it('says the table comes from declared dependencies when the project has no build record', async () => {
        await project.writeFiles({ 'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });
        bom.packages = {};
        stubRegistry({});

        await documentDependencies();

        expect(bom.arguments.slice(0, 2)).toEqual(['--omit', 'dev']);
        expect(await project.readFile('README.md')).toContain('This project has no build record, so the list is taken from its declared dependencies.');
    });

    it('lists each production dependency with its licence, and flags outdated and ageing packages in the tree', async () => {
        await project.writeFiles({ 'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });
        bom.packages = {
            'valibot@1.5.0': { licenses: 'MIT', repository: 'git+https://github.com/open-circle/valibot.git', licenseText: 'MIT License' },
            '@scope/current@2.0.0': { licenses: 'Apache-2.0', licenseText: 'Apache License' },
            'old@1.0.0': { licenses: 'BSD-3-Clause', repository: 'git://github.com/example/old.git#packages/old' },
            'lastmonth@1.0.0': { licenses: 'MIT' },
            'unreachable@1.0.0': { licenses: 'MIT' },
            'broken@1.0.0': { licenses: 'MIT' },
            'ahead@1.1.0-dev110.0': { licenses: 'MIT' }
        };
        licenseTree.tree = {
            dependencies: {
                valibot: { version: '1.5.0' },
                '@scope/current': { version: '2.0.0', dependencies: { old: { version: '1.0.0' }, untracked: { version: '0.1.0' } } },
                lastmonth: { version: '1.0.0' },
                unreachable: { version: '1.0.0' },
                broken: { version: '1.0.0' },
                ahead: { version: '1.1.0-dev110.0' }
            }
        };
        stubRegistry({
            valibot: { latest: '1.6.0', time: { '1.5.0': '2026-06-01T00:00:00Z', '1.6.0': '2026-09-02T00:00:00Z' } },
            '@scope/current': { latest: '2.0.0', time: { '2.0.0': '2026-09-01T00:00:00Z' } },
            old: { latest: '1.0.0', time: { '1.0.0': '2025-01-10T00:00:00Z' } },
            lastmonth: { latest: '1.0.0', time: { '1.0.0': '2026-08-10T00:00:00Z' } },
            unreachable: 'reject',
            broken: 'fail',
            ahead: { latest: '1.1.0-dev57.0', time: { '1.1.0-dev57.0': '2026-06-22T00:00:00Z', '1.1.0-dev110.0': '2026-09-10T00:00:00Z' } }
        });

        await documentDependencies('Apache-2.0;BSD-3-Clause;MIT');

        const readme = await project.readFile('README.md');
        expect(readme).toContain('confirmed to use Apache-2.0, BSD-3-Clause, or MIT');
        expect(readme).toContain(
            '|[valibot](https://github.com/open-circle/valibot)|1.5.0|MIT|[LICENSE](https://github.com/dpuse/dpuse-shared/blob/main/licenses/downloads/valibot@1.5.0-LICENSE.txt)|'
        );
        expect(readme).toContain(
            '|[@scope/current](https://www.npmjs.com/package/@scope/current)|2.0.0|Apache-2.0|[LICENSE](https://github.com/dpuse/dpuse-shared/blob/main/licenses/downloads/@scope/current@2.0.0-LICENSE.txt)|'
        );
        expect(await project.readFile('licenses/downloads/valibot@1.5.0-LICENSE.txt')).toBe('MIT License');
        expect(await project.readFile('licenses/downloads/@scope/current@2.0.0-LICENSE.txt')).toBe('Apache License');
        expect(readme).toContain('|[old](https://github.com/example/old)|1.0.0|BSD-3-Clause|⚠️  No license file|');

        expect(readme).toContain('- **[valibot](https://github.com/open-circle/valibot)** 1.5.0 — 3 mths ago: 2026-06-01 → latest: 1.6.0 — this month: 2026-09-02 ❗');
        expect(readme).toContain('- **[@scope/current](https://www.npmjs.com/package/@scope/current)** 2.0.0 — this month: 2026-09-01');
        expect(readme).toContain('  - **[old](https://github.com/example/old)** 1.0.0 — 20 mths ago: 2025-01-10 ⚠️');
        expect(readme).toContain('  - **untracked** 0.1.0\n');
        expect(readme).toContain('- **[lastmonth](https://www.npmjs.com/package/lastmonth)** 1.0.0 — 1 mth ago: 2026-08-10');
        // The registry's 'latest' was released before the installed version, so the package is not behind it.
        expect(readme).toContain('- **[ahead](https://www.npmjs.com/package/ahead)** 1.1.0-dev110.0 — this month: 2026-09-10\n');
        // Without registry data there is nothing to add after the version, and the missing dates are reported.
        expect(readme).toContain('- **[unreachable](https://www.npmjs.com/package/unreachable)** 1.0.0\n');
        expect(readme).toContain('- **[broken](https://www.npmjs.com/package/broken)** 1.0.0\n');
        expect(console.warn).toHaveBeenCalledWith('⚠️   No answer from the npm registry, so shown without release dates: broken, unreachable');
        // A request the registry never answers is given up on, so it cannot hang a release.
        expect(fetch).toHaveBeenCalledWith('https://registry.npmjs.org/valibot', { signal: expect.any(AbortSignal) as AbortSignal });
    });

    it('shows an outdated package without a release date', async () => {
        await project.writeFiles({ 'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });
        bom.packages = { 'undated@1.0.0': { licenses: 'MIT' } };
        licenseTree.tree = { dependencies: { undated: { version: '1.0.0' } } };
        stubRegistry({ undated: { latest: '2.0.0', time: {} } });

        await documentDependencies('MIT');

        const readme = await project.readFile('README.md');
        expect(readme).toContain('confirmed to use MIT, all of which allow commercial use.');
        expect(readme).toContain(
            'All are used as published. Where the build has to adjust a dependency so it can be bundled, the adjustment only affects how its files are located and loaded, never what the code does.'
        );
        expect(readme).toContain('- **[undated](https://www.npmjs.com/package/undated)** 1.0.0 — → latest: 2.0.0 ❗');
    });

    it('names two allowed licences with "or"', async () => {
        await project.writeFiles({ 'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });
        bom.packages = {};
        licenseTree.tree = {};
        stubRegistry({});

        await documentDependencies('Apache-2.0;MIT');

        expect(await project.readFile('README.md')).toContain('confirmed to use Apache-2.0 or MIT, all of which allow commercial use.');
    });

    it('claims commercial use only for standard licences, leaving any other to its own terms', async () => {
        await project.writeFiles({ 'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });
        bom.packages = {};
        licenseTree.tree = {};
        stubRegistry({});

        await documentDependencies('Custom: LICENSE.md;MIT');
        expect(await project.readFile('README.md')).toContain(
            'confirmed to use MIT, all of which allow commercial use, or Custom: LICENSE.md, whose own terms decide whether commercial use is allowed. All are used'
        );

        await documentDependencies('https://www.highcharts.com/license');
        const readme = await project.readFile('README.md');
        expect(readme).toContain('confirmed to use https://www.highcharts.com/license, whose own terms decide whether commercial use is allowed. All are used');
        expect(readme).not.toContain('all of which allow commercial use');
    });

    describe('licences', () => {
        it('exits when package.json names no repository, as each licence link points to the repository on GitHub', async () => {
            await project.writeFiles({ 'package.json': JSON.stringify({ name: '@dpuse/dpuse-shared' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });

            await expect(documentDependencies()).rejects.toThrow('process.exit(1)');

            const expectedError = new Error("package.json 'repository' field is required to link licence files.");
            expect(console.error).toHaveBeenCalledWith('❌  Error documenting dependencies', expectedError);
        });

        it('exits, naming each package whose licence is not allowed', async () => {
            const packages = { 'fine@1.0.0': { licenses: 'MIT' }, 'copyleft@2.0.0': { licenses: 'GPL-3.0-only' }, 'undeclared@3.0.0': {} };

            await expect(documentPackages(packages)).rejects.toThrow('process.exit(1)');

            const expectedError = new Error('Packages with licences not allowed: copyleft@2.0.0 (GPL-3.0-only), undeclared@3.0.0 (UNKNOWN).');
            expect(console.error).toHaveBeenCalledWith('❌  Error documenting dependencies', expectedError);
        });

        it('checks a licence expression as a whole, so a choice needs one allowed licence and a combination needs all', async () => {
            await documentPackages({ 'either@1.0.0': { licenses: '(MPL-2.0 OR Apache-2.0)' } }, 'Apache-2.0;MIT');
            expect(await listCheckedKeys()).toEqual(['either@1.0.0']);

            await expect(documentPackages({ 'both@1.0.0': { licenses: '(MIT AND CC-BY-3.0)' } }, 'MIT')).rejects.toThrow('process.exit(1)');
            const expectedError = new Error('Packages with licences not allowed: both@1.0.0 ((MIT AND CC-BY-3.0)).');
            expect(console.error).toHaveBeenCalledWith('❌  Error documenting dependencies', expectedError);
        });

        it('shows a licence held in a file or on a web page as custom, allowed only where the list names it', async () => {
            const packages = { 'paid@1.0.0': { licenses: 'SEE LICENSE IN LICENSE.md' }, 'charts@2.0.0': { licenses: 'https://www.example.com/license' } };

            await documentPackages(packages, 'Custom: LICENSE.md;https://www.example.com/license');

            const readme = await project.readFile('README.md');
            expect(readme).toContain('|1.0.0|Custom: LICENSE.md|');
            expect(readme).toContain('|2.0.0|Custom: https://www.example.com/license|');
            await expect(documentPackages(packages, 'MIT')).rejects.toThrow('process.exit(1)');
        });

        it('checks nothing when no licences are named', async () => {
            await documentPackages({ 'copyleft@2.0.0': { licenses: 'GPL-3.0-only' } }, '');

            expect(await listCheckedKeys()).toEqual(['copyleft@2.0.0']);
        });

        it('includes a package’s own copy of a dependency, and lists a package installed twice once', async () => {
            const nested = { 'inner@2.0.0': { licenses: 'MIT' }, 'twice@1.0.0': { licenses: 'MIT' } };

            await documentPackages({ 'outer@1.0.0': { licenses: 'MIT', nested }, 'twice@1.0.0': { licenses: 'MIT' } });

            expect(await listCheckedKeys()).toEqual(['inner@2.0.0', 'outer@1.0.0', 'twice@1.0.0']);
        });

        it('copies the README of a package with no licence file in its place, and shows a package with neither as having none', async () => {
            await project.writeFiles({ 'node_modules/stated/README.md': '# Stated\n\nLicence: MIT' });

            await documentPackages({ 'stated@1.0.0': { licenses: 'MIT', path: 'node_modules/stated' }, 'silent@1.0.0': { licenses: 'MIT', path: 'node_modules/silent' } });

            expect(await project.readFile('licenses/downloads/stated@1.0.0-LICENSE.txt')).toBe('# Stated\n\nLicence: MIT');
            const readme = await project.readFile('README.md');
            expect(readme).toContain(
                '|[stated](https://www.npmjs.com/package/stated)|1.0.0|MIT|[LICENSE](https://github.com/dpuse/dpuse-shared/blob/main/licenses/downloads/stated@1.0.0-LICENSE.txt)|'
            );
            expect(readme).toContain('|[silent](https://www.npmjs.com/package/silent)|1.0.0|MIT|⚠️  No license file|');
        });

        it('records each package’s author and folder, and does not keep the bill of materials', async () => {
            await documentPackages({ 'valibot@1.5.0': { licenses: 'MIT', author: 'Fabian Hiller', path: 'node_modules/valibot', licenseText: 'MIT License' } });

            expect(await readCheckedLicenses()).toEqual({
                'valibot@1.5.0': { licenses: 'MIT', publisher: 'Fabian Hiller', path: 'node_modules/valibot', licenseFile: 'downloads/valibot@1.5.0-LICENSE.txt' }
            });
            await expect(fs.access('licenses/bom.json')).rejects.toThrow();
        });
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Licence links point to the repository on GitHub, so every project names one, as the DPUse projects do.
function buildPackageJSON(fields: { name: string } & Record<string, unknown>): string {
    const repositoryName = fields.name.replace(/^@[^/]+\//, '');
    return JSON.stringify({ repository: { type: 'git', url: `git+https://github.com/dpuse/${repositoryName}.git` }, ...fields });
}

// npm registry answers, keyed by package name.
function stubRegistry(packages: Record<string, 'fail' | 'reject' | { latest: string; time: Record<string, string> }>): void {
    vi.stubGlobal(
        'fetch',
        vi.fn((url: string) => {
            const name = decodeURIComponent(url.replace('https://registry.npmjs.org/', ''));
            const entry = packages[name];
            if (entry === 'reject') return Promise.reject(new Error('network down'));
            const response =
                entry === undefined || entry === 'fail'
                    ? { ok: false, json: () => Promise.resolve({}) }
                    : { ok: true, json: () => Promise.resolve({ 'dist-tags': { latest: entry.latest }, time: entry.time }) };
            return Promise.resolve(response);
        })
    );
}

// The fixture packages as CycloneDX lists them: a scope is the component's group, and a licence is an identifier, an
// expression or a plain name according to its form.
function buildComponents(packages: Record<string, PackageFixture>): object[] {
    return Object.entries(packages).map(([packageKey, fixture]) => {
        const versionIndex = packageKey.lastIndexOf('@');
        const fullName = packageKey.slice(0, versionIndex);
        const scopeEnd = fullName.startsWith('@') ? fullName.indexOf('/') : -1;
        const licenseText = fixture.licenseText === undefined ? undefined : { content: Buffer.from(fixture.licenseText).toString('base64'), encoding: 'base64' };
        return {
            ...(scopeEnd !== -1 && { group: fullName.slice(0, scopeEnd) }),
            name: fullName.slice(scopeEnd + 1),
            version: packageKey.slice(versionIndex + 1),
            ...(fixture.author !== undefined && { author: fixture.author }),
            licenses: fixture.licenses === undefined ? [] : [buildLicenseChoice(fixture.licenses)],
            externalReferences: fixture.repository === undefined ? [] : [{ type: 'vcs', url: fixture.repository }],
            properties: fixture.path === undefined ? [] : [{ name: 'cdx:npm:package:path', value: fixture.path }],
            evidence: licenseText === undefined ? {} : { licenses: [{ license: { name: 'file: LICENSE', text: licenseText } }] },
            components: buildComponents(fixture.nested ?? {})
        };
    });
}

function buildLicenseChoice(licenses: string): object {
    if (licenses.includes(' OR ') || licenses.includes(' AND ')) return { expression: licenses };
    return /^[\w.+-]+$/.test(licenses) ? { license: { id: licenses } } : { license: { name: licenses } };
}

// Documents a project with no build record whose installed packages are the ones given.
async function documentPackages(packages: Record<string, PackageFixture>, allowedLicenses?: string): Promise<void> {
    await project.writeFiles({ 'package.json': buildPackageJSON({ name: '@dpuse/dpuse-shared' }), 'README.md': buildReadme('DEPENDENCY_LICENSES') });
    bom.packages = packages;
    licenseTree.tree = {};
    stubRegistry({});
    await documentDependencies(allowedLicenses);
}

async function listCheckedKeys(): Promise<string[]> {
    return Object.keys(await readCheckedLicenses());
}

async function readCheckedLicenses(): Promise<object> {
    return JSON.parse(await fs.readFile('licenses/licenses.json', 'utf-8')) as object;
}
