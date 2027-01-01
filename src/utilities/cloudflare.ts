// ── External Dependencies & Registrations
import os from 'node:os';
import type { PackageJson } from 'type-fest';
import path from 'node:path';
import { promises as fs, type ObjectEncodingOptions } from 'node:fs';

// ── DPUse Framework
import type { ModuleConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import { execCommand, getDirectoryEntries, getStatsForPath, resolveSampleDataContentType, writeJSONFile } from '@/utilities';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// A file to upload, and the key it is stored under in the bucket.
interface BulkPutFile {
    file: string;
    key: string;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

// A '.wasm' file must be served as 'application/wasm', or browsers refuse to compile it while it downloads and
// Cloudflare does not compress it.
const MODULE_CONTENT_TYPES: Record<string, string> = { '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };
const SAMPLE_DATA_BUCKET = 'dpuse-sample-data-eu';

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Uploads a folder of sample data, and the folders inside it, under the same name in the sample data bucket. Files are
// grouped by content type and each group goes up in one Wrangler call, which uploads its files in parallel.
export async function uploadDirectoryToR2(sourceDirectory: string, uploadDirectory: string): Promise<void> {
    const files = await listFilesRecursively(`${sourceDirectory}/${uploadDirectory}`, uploadDirectory);
    const filesByContentType = Map.groupBy(files, ({ key }) => resolveSampleDataContentType(key));
    for (const [contentType, contentTypeFiles] of filesByContentType) await bulkPutToR2(SAMPLE_DATA_BUCKET, contentTypeFiles, ['--content-type', contentType]);
}

// Uploads the sample data: the 'application' and 'fileStore' folders, then their indexes, then the project's config, which
// tells dpuse-app the version. The config goes last, so the app never shows a version whose files are not there yet. The
// indexes and the config are always checked with the server before a cached copy is reused, so a release is seen at once.
export async function uploadSampleDataToR2(sourceDirectory: string): Promise<void> {
    await uploadDirectoryToR2(sourceDirectory, 'application');
    await uploadDirectoryToR2(sourceDirectory, 'fileStore');
    const indexFiles = ['applicationIndex.json', 'fileStoreIndex.json'].map((name) => ({ file: `${sourceDirectory}/${name}`, key: name }));
    const options = ['--content-type', 'application/json', '--cache-control', 'no-cache'];
    await bulkPutToR2(SAMPLE_DATA_BUCKET, indexFiles, options);
    await bulkPutToR2(SAMPLE_DATA_BUCKET, [{ file: 'config.json', key: 'config.json' }], options);
}

// Sends the release secret, because dpuse-api lets only a release change the module list. Each project's publish
// workflow reads it from the GitHub secret 'DPUSE_RELEASE_SECRET': the organisation secret for the public projects, and
// a repo secret in each private one, because a private repo cannot read an organisation secret on GitHub's free plan.
//
// NOTE: Each project's publish workflow hands Wrangler the GitHub secret 'CLOUDFLARE_PUBLISH_TOKEN'. The secret holds
// one of two Cloudflare tokens, each allowed only what its projects do, so a compromised release in a repo that only
// uploads files cannot replace the live app:
// - 'CLOUDFLARE_PUBLISH_TOKEN_R2_UPLOAD', for projects that only upload files to R2. The organisation secret for the
//   connectors, tools, presenters, cookbooks and dpuse-resources, and a repo secret in dpuse-engine, because a private
//   repo cannot read an organisation secret on GitHub's free plan.
// - 'CLOUDFLARE_PUBLISH_TOKEN_WORKERS_DEPLOY', a repo secret in dpuse-api, dpuse-app and dpuse-kb, which deploy
//   Workers. A repo secret is used in place of the organisation secret of the same name.
// dpuse-shared, dpuse-development and eslint-config-dpuse never call Cloudflare, so the organisation secret is not
// shared with them.
export async function uploadModuleConfigToDO(configJSON: ModuleConfig): Promise<void> {
    const releaseSecret = process.env['DPUSE_RELEASE_SECRET'];
    if (releaseSecret == null || releaseSecret === '') throw new Error("'DPUSE_RELEASE_SECRET' is not set, so dpuse-api would refuse this module's config.");
    const stateId = configJSON.id;
    const options = {
        body: JSON.stringify(configJSON),
        headers: { Authorization: `Bearer ${releaseSecret}`, 'Content-Type': 'application/json' },
        method: 'PUT'
    };
    const response = await fetch(`https://api.dpuse.app/configs/${stateId}`, options);
    if (!response.ok) throw new Error(await response.text());
}

// Uploads the files at the top of 'dist', without source maps, under the module's versioned folder. The upload path
// starts with the bucket name. Files are grouped by content type and each group goes up in one Wrangler call.
export async function uploadModuleToR2(packageJSON: PackageJson, uploadDirectoryPath: string): Promise<void> {
    const version = `v${packageJSON.version ?? 'unknown'}`;
    const [bucket = '', ...folders] = uploadDirectoryPath.replaceAll('\\', '/').split('/');
    const keyPrefix = `${folders.join('/')}_${version}`;
    const entries = await getDirectoryEntries('dist', { withFileTypes: true } as ObjectEncodingOptions);
    const files = entries
        .filter((entry) => !entry.isDirectory() && !entry.name.endsWith('.map'))
        .map((entry) => ({ file: `dist/${entry.name}`, key: `${keyPrefix}/${entry.name}` }));
    for (const { file, key } of files) console.info(`⚙️ Uploading '${file}' → '${bucket}/${key}'...`);
    const filesByContentType = Map.groupBy(files, ({ key }) => MODULE_CONTENT_TYPES[path.extname(key)] ?? 'application/octet-stream');
    for (const [contentType, contentTypeFiles] of filesByContentType) await bulkPutToR2(bucket, contentTypeFiles, ['--content-type', contentType]);
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// One 'wrangler r2 bulk put' call, which reads the files to upload from a list in a temporary file. Modules and the
// sample data in dpuse-resources are both published this way.
//
// NOTE: Wrangler marks 'r2 bulk put' as experimental and leaves it out of its list of commands, so it may change. Check
// it when a publishing project upgrades Wrangler. As of Wrangler 4.159, the list is a JSON array of '{ key, file }', an
// entry cannot set options of its own, and options such as '--content-type' and '--cache-control' apply to every file
// in the call, which is why files are grouped by content type. The tests pin the arguments this function passes, so
// they catch a change made here but not a change in Wrangler. If the command is withdrawn, fall back to one 'r2 object
// put' per file, as before (slow: one Wrangler process per file), or upload through R2's S3-compatible API.
//
// Without '--force' Wrangler asks whether to overwrite existing objects. Run from a script it answers yes by itself,
// but if that default became no, it would upload nothing and still exit as a success.
async function bulkPutToR2(bucket: string, files: BulkPutFile[], options: string[]): Promise<void> {
    if (files.length === 0) return;
    const listFolderPath = await fs.mkdtemp(path.join(os.tmpdir(), 'dpuse-r2-bulk-'));
    const listFilePath = path.join(listFolderPath, 'files.json');
    try {
        await writeJSONFile(listFilePath, files);
        console.info(`⚙️ Uploading ${String(files.length)} files (${options.join(' ')})...`);
        await execCommand(undefined, 'wrangler', ['r2', 'bulk', 'put', bucket, '--filename', listFilePath, ...options, '--jurisdiction=eu', '--remote', '--force']);
    } finally {
        await fs.rm(listFolderPath, { force: true, recursive: true });
    }
}

// Skips hidden files, such as '.DS_Store', which only exist on a developer's machine.
async function listFilesRecursively(sourcePath: string, keyPrefix: string): Promise<BulkPutFile[]> {
    const names = await getDirectoryEntries(sourcePath);
    const files: BulkPutFile[] = [];
    for (const name of names) {
        if (name.startsWith('.')) continue;
        const itemPath = `${sourcePath}/${name}`;
        const key = `${keyPrefix}/${name}`;
        const stats = await getStatsForPath(itemPath);
        if (stats.isDirectory()) files.push(...(await listFilesRecursively(itemPath, key)));
        else files.push({ file: itemPath, key });
    }
    return files;
}
