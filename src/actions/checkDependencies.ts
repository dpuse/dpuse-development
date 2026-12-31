// ── External Dependencies & Registrations
import path from 'node:path';
import type { RcOptions } from 'npm-check-updates';
import { run as runNpmCheckUpdates } from 'npm-check-updates';

// ── Local Framework
import { execCommandForErrorOutput, isConfirmedInTerminal, logOperationHeader, logOperationSuccess, logStepHeader } from '@/utilities';
import { readJSONFile, readTextFileOrNull, RUST_WORKSPACE_PATH, spawnCommand, writeJSONFile } from '@/utilities';
import { reportIgnoredAdvisories, reportRemovableSharedFlaws } from '@/actions/auditDependencies';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

type AllowScripts = Record<string, boolean>;

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Identifies outdated dependencies using npm outdated and npm-check-updates with option to automatically install
 *  latest versions. In a project with Rust code, then lists the Rust crates Cargo would update and updates them when
 *  the user agrees. */
export async function checkDependencies(): Promise<void> {
    try {
        logOperationHeader('Check Dependencies');

        await spawnCommand("1️⃣  Check using 'npm outdated'", 'npm', ['outdated'], true);

        logStepHeader("2️⃣  Check using 'npm-check-updates'");
        let rcOptions: RcOptions = {};
        try {
            rcOptions = await readJSONFile<RcOptions>(path.resolve(process.cwd(), '.ncurc.json'));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        await runNpmCheckUpdates({ interactive: true, upgrade: true, dep: 'dev,prod,peer,optional', install: 'never', ...rcOptions });

        // Not strict here, otherwise an upgraded package with a pinned approval fails the install before step 5 can move its pin.
        // No audit summary, as step 4 reports what is left once it has fixed what it can.
        await spawnCommand('3️⃣  Install updated dependencies', 'npm', ['install', '--prefer-online', '--no-strict-allow-scripts', '--no-audit', '--no-fund']);

        // Only upgrades the version ranges in package.json already allow; never '--force', which makes breaking ones. Runs before
        // the pins move in step 5, so a package it upgrades has its pin moved too. npm exits with an error while vulnerabilities
        // it cannot fix remain, such as those waiting on an upstream release, so that is reported without stopping the check.
        await spawnCommand('4️⃣  Fix vulnerabilities where a compatible upgrade exists', 'npm', ['audit', 'fix', '--no-strict-allow-scripts', '--no-fund'], true);
        await reportIgnoredAdvisories('4️⃣  Name the advisories above that the CI audit ignores');
        await reportRemovableSharedFlaws();

        // Only packages already approved are re-approved, so a newly added install script still waits for review in step 8.
        // Name-only approvals already cover every version, so only pinned ones need moving. Runs before prune, which would
        // otherwise delete a pin to an upgraded version as 'not installed' before it could be moved.
        const pinnedPackageNames = await getPinnedPackageNames();
        if (pinnedPackageNames.length > 0) {
            await spawnCommand('5️⃣  Move install-script pins to installed versions', 'npm', ['install-scripts', 'approve', ...pinnedPackageNames]);
        } else {
            logStepHeader('5️⃣  No pinned install-script approvals to move');
        }

        // Runs before the rebuild in step 7. A rebuild leaves npm's record of 'node_modules' out of date, and prune
        // then misses install scripts that 'npm install' still sees. Also macOS only, as elsewhere it drops entries for
        // macOS-only packages that are not installed. Prune judges a package by its installed 'package.json', but
        // 'npm install' goes by the lockfile's 'hasInstallScript'. The two disagree for 'fsevents' 2.3.3 (seen in npm
        // 12.0.1 and 12.2.1), so entries the lockfile still needs are put back, or step 8 fails.
        if (process.platform === 'darwin') {
            const allowScriptsBeforePrune = await readAllowScripts();
            await spawnCommand('6️⃣  Remove unused install-script entries', 'npm', ['install-scripts', 'prune']);
            await restoreInstallScriptEntries(allowScriptsBeforePrune);
        } else {
            logStepHeader('6️⃣  Skipped removing unused install-script entries (macOS only)');
        }

        // Not strict, so any install script still awaiting review is reported once, by step 8.
        if (pinnedPackageNames.length > 0) {
            await spawnCommand('7️⃣  Run install scripts skipped in steps 3 and 4', 'npm', ['rebuild', ...pinnedPackageNames, '--no-strict-allow-scripts']);
        }

        // The same check a plain 'npm install' makes, which 'npm install-scripts ls' does not always agree with. Fails listing any
        // install scripts still awaiting review. Step 4 has already reported the audit.
        await spawnCommand('8️⃣  Confirm every install script is reviewed', 'npm', ['install', '--strict-allow-scripts', '--no-audit', '--no-fund']);

        await updateRustCrates();

        logOperationSuccess('Dependencies checked');
    } catch (error) {
        console.error('❌  Error checking dependencies', error);
        process.exit(1);
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Rust crates are Cargo's to update, not npm's, so a project with Rust code has a step of its own. 'cargo update' makes
// every update at once without asking, so the updates are listed first and made only when the user agrees, as
// 'npm-check-updates' asks before it changes anything. Only 'Cargo.lock' changes, within the versions 'Cargo.toml' allows.
async function updateRustCrates(): Promise<void> {
    if ((await readTextFileOrNull(RUST_WORKSPACE_PATH)) === null) return;

    const cargoArguments = ['update', '--manifest-path', RUST_WORKSPACE_PATH];
    const report = await execCommandForErrorOutput("9️⃣  Check Rust crates using 'cargo update'", 'cargo', [...cargoArguments, '--dry-run']);
    // Cargo also reports the sources it read, such as 'Updating crates.io index'. A crate that would change has a version.
    const updateLines = report.split('\n').filter((line) => /^\s*(?:Adding|Downgrading|Removing|Updating) \S+ v\d/u.test(line));
    if (updateLines.length === 0) {
        console.log('Every Rust crate is up to date.');
        return;
    }
    console.log(updateLines.join('\n'));

    if (!(await isConfirmedInTerminal('Update the Rust crates listed?'))) {
        logStepHeader('🔟  Rust crates left as they are');
        return;
    }
    await spawnCommand('🔟  Update Rust crates', 'cargo', cargoArguments);
    console.log("Rebuild the WebAssembly with 'npm run build:wasm' and run the tests before releasing.");
}

// Keys are 'name', 'name@version' or '@scope/name@version'. An '@' after the first character marks a pin; it and the version
// are dropped so npm matches every installed version.
async function getPinnedPackageNames(): Promise<string[]> {
    const allowScripts = await readAllowScripts();
    const names = Object.entries(allowScripts)
        .filter(([key, isAllowed]) => isAllowed && key.lastIndexOf('@') > 0)
        .map(([key]) => key.slice(0, key.lastIndexOf('@')));
    return [...new Set(names)];
}

async function readAllowScripts(): Promise<AllowScripts> {
    const { allowScripts = {} } = await readJSONFile<{ allowScripts?: AllowScripts }>(path.resolve(process.cwd(), 'package.json'));
    return allowScripts;
}

// Puts back each entry prune removed whose package the lockfile still marks 'hasInstallScript', in its original place.
async function restoreInstallScriptEntries(allowScriptsBeforePrune: AllowScripts): Promise<void> {
    const packageJSONPath = path.resolve(process.cwd(), 'package.json');
    const packageJSON = await readJSONFile<{ allowScripts?: AllowScripts }>(packageJSONPath);
    const allowScriptsAfterPrune = packageJSON.allowScripts ?? {};
    const removedKeys = Object.keys(allowScriptsBeforePrune).filter((key) => !Object.hasOwn(allowScriptsAfterPrune, key));
    if (removedKeys.length === 0) return;

    const { packages = {} } = await readJSONFile<{ packages?: Record<string, { hasInstallScript?: boolean; version?: string }> }>(path.resolve(process.cwd(), 'package-lock.json'));
    const lockedPackages = Object.entries(packages);

    const restoredKeys = removedKeys.filter((key) => {
        const pinIndex = key.lastIndexOf('@');
        const name = pinIndex > 0 ? key.slice(0, pinIndex) : key;
        const version = pinIndex > 0 ? key.slice(pinIndex + 1) : undefined;
        return lockedPackages.some(
            ([lockPath, lockedPackage]) =>
                lockPath.endsWith(`node_modules/${name}`) && lockedPackage.hasInstallScript === true && (version === undefined || lockedPackage.version === version)
        );
    });
    if (restoredKeys.length === 0) return;

    packageJSON.allowScripts = Object.fromEntries(
        Object.entries(allowScriptsBeforePrune).filter(([key]) => Object.hasOwn(allowScriptsAfterPrune, key) || restoredKeys.includes(key))
    );
    await writeJSONFile(packageJSONPath, packageJSON);
    logStepHeader(`6️⃣  Restored install-script entries the lockfile still needs: ${restoredKeys.join(', ')}`);
}
