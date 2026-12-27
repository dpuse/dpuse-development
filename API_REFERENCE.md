# API Reference

Every export, grouped by import path. This file is updated each time `npm run document` is run, and with each release.

## @dpuse/dpuse-development

### Functions

- **`auditDependencies`**`()`
    > Audit the project's dependencies for known security vulnerabilities.
- **`buildProject`**`()`
    > Builds the package using Vite. Output to '/dist' directory. Builds bundle analysis reports.
- **`checkProject`**`()`
    > Checks the configuration files against the DPUse templates, then lists outdated dependencies.
- **`documentProject`**`(allowedLicenses?: string)`
    > Regenerates every generated section of the README, in the order they appear, then the API reference where the project keeps one.
- **`formatCode`**`()`
    > Uses prettier to enforce formatting style rules.
- **`formatRustCode`**`()`
    > Uses rustfmt to enforce formatting style rules on a project's Rust code. Apart from 'formatCode', so the Rust is only reformatted when asked for.
- **`lintCode`**`()`
    > Uses eslint to check the code for potential errors and enforces coding style rules, then type-checks the project. In a project with Rust code, then checks the Rust with Clippy.
- **`publishProject`**`()`
    > Publishes the project to npm, uploads it to DPUse, or both, as its module type requires. Run by the 'publish.yml' workflow.
- **`resolveSampleDataContentType`**`(key: string)`
    > Looks up a sample data file's content type from its key, with dpuse-shared's table, so the bucket and the connectors describe a file the same way. A licence is text. Any other file the table does not cover still goes up, as 'application/octet-stream', with a warning so its extension can be added.
- **`syncProjectWithGitHub`**`()`
    > Synchronise the local repository with the main GitHub repository.
- **`testProject`**`(testTypeIds?: TestTypeId[])`
    > Runs the requested types of test, skipping any type this project has not configured.
- **`triggerGitHubRelease`**`()`
    > Create a GitHub release for the current version, which triggers the 'publish.yml' workflow.

## @dpuse/dpuse-development/vite

### Functions

- **`recordShippedPackages`**`()`
    > Records which installed packages a build ships, read from the bundler's own list of what it put in each output file. The bundler lists a stylesheet as one module whatever it brings in with '@import', so those are read from the stylesheet itself. Modules loaded at run time by URL are not part of the build, so are not recorded; each reports its own. A bundled package that publishes its own record, as DPUse packages do, adds the packages bundled inside it.

### Constants

- **`SHIPPED_PACKAGES_FILE_NAME`**`: string`

### Types

- **`ShippedPackagesRecord`**
    > What a build ships: the installed packages whose code, styles or assets are in its output, as 'name@version', and the packages its output still imports by name, which whoever installs it also receives.
