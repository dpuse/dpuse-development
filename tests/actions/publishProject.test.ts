// ── External Dependencies & Registrations
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── Local Framework
import { publishProject } from '@/actions/publishProject';
import { spawnCommand } from '@/utilities';
import { spawnedCommands } from '../support/projectCommands';
import { collectConsoleOutput, useTemporaryProject } from '../support/temporaryProject';
import { uploadModuleConfigToDO, uploadModuleToR2, uploadSampleDataToR2 } from '@/utilities/cloudflare';

// ── Mocks ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// Commands and uploads are recorded rather than run.
vi.mock('@/utilities', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    spawnCommand: vi.fn(() => Promise.resolve())
}));
vi.mock('@/utilities/cloudflare', () => ({
    uploadModuleConfigToDO: vi.fn(() => Promise.resolve()),
    uploadModuleToR2: vi.fn(() => Promise.resolve()),
    uploadSampleDataToR2: vi.fn(() => Promise.resolve())
}));

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const project = useTemporaryProject();

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

beforeEach(() => {
    vi.mocked(spawnCommand).mockClear().mockResolvedValue();
    vi.mocked(uploadModuleConfigToDO).mockClear();
    vi.mocked(uploadModuleToR2).mockClear();
    vi.mocked(uploadSampleDataToR2).mockClear();
});

describe('publishProject', () => {
    it('uploads the engine to its own folder', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '2.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-engine' }) });

        await publishProject();

        expect(uploadModuleToR2).toHaveBeenCalledWith(expect.objectContaining({ version: '2.0.0' }), 'dpuse-engine-eu/engine');
        expect(uploadModuleConfigToDO).toHaveBeenCalledWith({ id: 'dpuse-engine' });
    });

    it('publishes a module that is not uploaded to npm only', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-shared' }) });

        await publishProject();

        expect(spawnedCommands()).toEqual(['npm publish --provenance']);
        expect(collectConsoleOutput()).toContain('2️⃣  Registration NOT required');
        expect(uploadModuleToR2).not.toHaveBeenCalled();
        expect(uploadModuleConfigToDO).not.toHaveBeenCalled();
    });

    it('uploads a tool to DPUse without publishing it to npm', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-tool-file-previewer' }) });

        await publishProject();

        expect(spawnedCommands()).toEqual([]);
        expect(collectConsoleOutput()).toContain('1️⃣  Publishing to npm NOT required');
        expect(uploadModuleToR2).toHaveBeenCalledWith(expect.objectContaining({ version: '1.0.0' }), 'dpuse-engine-eu/tools/file-previewer');
    });

    it('publishes the shared reader library to npm and uploads it to DPUse under its whole name', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-reader-shared' }) });

        await publishProject();

        expect(spawnedCommands()).toEqual(['npm publish --provenance']);
        expect(uploadModuleToR2).toHaveBeenCalledWith(expect.objectContaining({ version: '1.0.0' }), 'dpuse-engine-eu/tools/reader-shared');
        expect(uploadModuleConfigToDO).toHaveBeenCalledWith({ id: 'dpuse-reader-shared' });
    });

    it('uploads a connector to DPUse without publishing it to npm', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-connector-dropbox' }) });

        await publishProject();

        expect(spawnedCommands()).toEqual([]);
        expect(collectConsoleOutput()).toContain('1️⃣  Publishing to npm NOT required');
        expect(uploadModuleToR2).toHaveBeenCalledWith(expect.objectContaining({ version: '1.0.0' }), 'dpuse-engine-eu/connectors/dropbox');
    });

    it('deploys the app before storing its configuration, so it is never announced before it is live', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-app' }) });

        await publishProject();

        expect(spawnedCommands()).toEqual(['npm run deploy']);
        expect(uploadModuleConfigToDO).toHaveBeenCalledExactlyOnceWith({ id: 'dpuse-app' });
        expect(uploadModuleToR2).not.toHaveBeenCalled();
        expect(vi.mocked(spawnCommand).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(uploadModuleConfigToDO).mock.invocationCallOrder[0] ?? 0);
        expect(collectConsoleOutput()).toContain("Project version '1.0.0' published.");
    });

    it('deploys the API with its own deploy script', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-api' }) });

        await publishProject();

        expect(spawnedCommands()).toEqual(['npm run deploy']);
        expect(collectConsoleOutput()).toContain('1️⃣  Publishing to npm NOT required');
        expect(uploadModuleToR2).not.toHaveBeenCalled();
    });

    it('deploys the knowledge base with its own deploy script', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-kb' }) });

        await publishProject();

        expect(spawnedCommands()).toEqual(['npm run deploy']);
        expect(collectConsoleOutput()).toContain('3️⃣  Registration NOT required');
        expect(uploadModuleToR2).not.toHaveBeenCalled();
    });

    it('uploads the sample data to R2, with nothing to publish to npm or register', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-resources' }) });

        await publishProject();

        expect(uploadSampleDataToR2).toHaveBeenCalledWith('public');
        expect(spawnedCommands()).toEqual([]);
        expect(collectConsoleOutput()).toContain('3️⃣  Upload sample data');
    });

    it('exits when the npm publish fails', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-shared' }) });
        vi.mocked(spawnCommand).mockRejectedValueOnce(new Error('npm failed'));

        await expect(publishProject()).rejects.toThrow('process.exit(1)');
    });

    it('exits when the upload fails', async () => {
        await project.writeFiles({ 'package.json': JSON.stringify({ version: '1.0.0' }), 'config.json': JSON.stringify({ id: 'dpuse-app' }) });
        vi.mocked(uploadModuleConfigToDO).mockRejectedValueOnce(new Error('offline'));

        await expect(publishProject()).rejects.toThrow('process.exit(1)');
    });
});
