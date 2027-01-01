// ── External Dependencies & Registrations
import type { PackageJson } from 'type-fest';

// ── DPUse Framework
import type { ModuleConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import { getModuleTypeConfig, logOperationHeader, logOperationSuccess, logStepHeader, type ModuleTypeConfig, readJSONFile, spawnCommand } from '@/utilities';
import { uploadModuleConfigToDO, uploadModuleToR2, uploadSampleDataToR2 } from '@/utilities/cloudflare';

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Publishes the project to npm, uploads it to DPUse, or both, as its module type requires. Run by the 'publish.yml' workflow. */
export async function publishProject(): Promise<void> {
    try {
        logOperationHeader('Publish Project');

        const packageJSON = await readJSONFile<PackageJson>('package.json');
        const configJSON = await readJSONFile<ModuleConfig>('config.json');
        const moduleTypeConfig = getModuleTypeConfig(configJSON.id);

        // Where a module goes is set by its type, so every project calls this the same way.
        if (moduleTypeConfig.publishedTo === 'npm') {
            await spawnCommand('1️⃣  Publish to npm', 'npm', ['publish', '--provenance']);
        } else {
            logStepHeader('1️⃣  Publishing to npm NOT required');
        }

        // The API, the app and the knowledge base are published by their own 'deploy' scripts: the API's and the app's
        // deploy their Workers, and the knowledge base's deploys the site, which holds the app library's files. Each
        // deploys before it is registered, so the app is never told of a version that is not live yet.
        const isDeployedByScript = ['api', 'app', 'kb'].includes(moduleTypeConfig.publishedTo);
        if (isDeployedByScript) await spawnCommand('2️⃣  Deploy', 'npm', ['run', 'deploy']);

        await registerModule(isDeployedByScript ? '3️⃣ ' : '2️⃣ ', packageJSON, configJSON, moduleTypeConfig);

        // The sample data has no module to register. Its files, indexes and config go to R2; the workflow has already
        // built the indexes with 'npm run build'.
        if (moduleTypeConfig.publishedTo === 'sampleData') {
            logStepHeader('3️⃣  Upload sample data');
            await uploadSampleDataToR2('public');
        }

        logOperationSuccess(`Project version '${packageJSON.version ?? 'unknown'}' published.`);
    } catch (error) {
        console.error('❌  Error publishing project', error);
        process.exit(1);
    }
}

export async function registerModule(stepIcon: string, packageJSON: PackageJson, configJSON: ModuleConfig, moduleTypeConfig: ModuleTypeConfig): Promise<void> {
    if (moduleTypeConfig.typeId === 'app') {
        logStepHeader(`${stepIcon} Register module`);
        await uploadModuleConfigToDO(configJSON);
    } else if (moduleTypeConfig.typeId === 'engine') {
        logStepHeader(`${stepIcon} Register module`);
        await uploadModuleToR2(packageJSON, `dpuse-engine-eu/${moduleTypeConfig.uploadGroupName ?? 'unknown'}`);
        await uploadModuleConfigToDO(configJSON); // This MUST follow 'uploadModuleToR2', otherwise the app will receive a message a new engine is available and try to access it before it is uploaded to R2.
    } else if (moduleTypeConfig.uploadGroupName === undefined) {
        logStepHeader(`${stepIcon} Registration NOT required`);
    } else {
        logStepHeader(`${stepIcon} Register module`);
        // A module's folder is its id without its type's prefix: 'file-previewer' for 'dpuse-tool-file-previewer'. A
        // module whose id is the whole prefix keeps all but 'dpuse-': 'reader-shared' for 'dpuse-reader-shared'.
        const typePrefix = `${moduleTypeConfig.idPrefix}-`;
        const moduleTypeName = configJSON.id.startsWith(typePrefix) ? configJSON.id.slice(typePrefix.length) : configJSON.id.replace(/^dpuse-/u, '');
        await uploadModuleToR2(packageJSON, `dpuse-engine-eu/${moduleTypeConfig.uploadGroupName}/${moduleTypeName}`);
        await uploadModuleConfigToDO(configJSON); // This MUST follow 'uploadModuleToR2', otherwise the app will receive a message a new module is available and try to access it before it is uploaded to R2.
    }
}
