## Fallow: no findings found

## Fallow: 1 clone group found (0.4% duplication)

### Duplication

**Clone group 1** (9 lines, 2 instances)

- `src/utilities/index.ts:182-190`
- `src/utilities/index.ts:197-205`

### Clone Families

**Family 1** (1 group, 9 lines across `src/utilities/index.ts`)

- Extract shared function (9 lines) from index.ts, index.ts (~9 lines saved)

**Summary:** 18 duplicated lines (0.4%) across 1 file

## Vital Signs

| Metric | Value |
|:-------|------:|
| Total LOC | 4434 |
| Avg Cyclomatic | 3.1 |
| P90 Cyclomatic | 7 |
| Cyclomatic units | Functions: 364, module scopes: 0, templates: 0 |
| Dead Files | 0.0% |
| Dead Exports | 0.0% |
| Maintainability (avg) | 91.8 |
| Hotspots (since 12 months) | 1 |
| Circular Deps | 0 |
| Unused Deps | 0 |

## Fallow: 1 high complexity function

| File | Function | Severity | Cyclomatic | Cognitive | CRAP | Lines |
|:-----|:---------|:---------|:-----------|:----------|:-----|:------|
| `src/actions/auditDependencies.ts:136` | `reportRemovableSharedFlaws` | moderate | 9 | 16 **!** | - | 22 |

**!** marks the dimension that breached.

**30** files, **364** functions analyzed (thresholds: cyclomatic > 20, cognitive > 15, CRAP >= 30.0)

### File Health Scores (27 files)

| File | Maintainability | Fan-in | Fan-out | Dead Code | Density | Risk |
|:-----|:---------------|:-------|:--------|:----------|:--------|:-----|
| `src/actions/documentQualitySecurity.ts` | 91.2 | 1 | 1 | 0% | 0.20 | 17.0 |
| `src/actions/documentDependencies.ts` | 84.3 | 1 | 3 | 0% | 0.34 | 13.1 |
| `src/actions/documentBundleSizes.ts` | 87.6 | 1 | 1 | 0% | 0.32 | 13.0 |
| `src/utilities/rustCrates.ts` | 90.0 | 1 | 1 | 0% | 0.24 | 13.0 |
| `src/utilities/apiReference.ts` | 82.5 | 1 | 1 | 0% | 0.49 | 12.0 |
| `src/actions/documentOpening.ts` | 91.2 | 1 | 1 | 0% | 0.20 | 12.0 |
| `src/actions/documentUsage.ts` | 90.9 | 1 | 1 | 0% | 0.21 | 10.0 |
| `src/actions/auditDependencies.ts` | 90.0 | 2 | 1 | 0% | 0.24 | 9.0 |
| `src/vite.ts` | 91.3 | 1 | 0 | 0% | 0.29 | 8.3 |
| `src/utilities/index.ts` | 93.4 | 24 | 0 | 0% | 0.22 | 8.0 |
| `src/actions/checkDependencies.ts` | 89.6 | 1 | 2 | 0% | 0.20 | 7.0 |
| `src/actions/publishProject.ts` | 90.2 | 1 | 2 | 0% | 0.18 | 7.0 |
| `src/actions/checkConfigFiles.ts` | 90.6 | 1 | 1 | 0% | 0.22 | 7.0 |
| `src/actions/documentContributingLicense.ts` | 92.1 | 1 | 1 | 0% | 0.17 | 7.0 |
| `src/actions/testProject.ts` | 93.6 | 1 | 1 | 0% | 0.12 | 7.0 |
| `src/actions/documentProject.ts` | 87.5 | 1 | 9 | 0% | 0.11 | 6.0 |
| `src/actions/syncProjectWithGitHub.ts` | 93.7 | 1 | 1 | 0% | 0.13 | 6.0 |
| `src/actions/lintCode.ts` | 94.2 | 1 | 1 | 0% | 0.13 | 5.0 |
| `src/utilities/cloudflare.ts` | 91.8 | 1 | 1 | 0% | 0.18 | 4.0 |
| `src/actions/buildProject.ts` | 94.3 | 1 | 1 | 0% | 0.14 | 3.0 |
| `src/actions/documentActions.ts` | 95.4 | 1 | 1 | 0% | 0.06 | 3.0 |
| `src/actions/formatRustCode.ts` | 95.4 | 1 | 1 | 0% | 0.13 | 3.0 |
| `src/actions/triggerGitHubRelease.ts` | 95.4 | 1 | 1 | 0% | 0.12 | 3.0 |
| `src/actions/documentApiReference.ts` | 94.4 | 1 | 2 | 0% | 0.08 | 2.0 |
| `src/actions/formatCode.ts` | 94.8 | 1 | 1 | 0% | 0.16 | 2.0 |
| `vite.config.ts` | 99.4 | 0 | 0 | 0% | 0.02 | 2.0 |
| `src/actions/checkProject.ts` | 95.0 | 1 | 2 | 0% | 0.08 | 1.0 |

**Average maintainability index:** 91.8/100

### Hotspots (24 files, since 12 months)

| File | Score | Commits | Churn | Density | Fan-in | Trend |
|:-----|:------|:--------|:------|:--------|:-------|:------|
| `src/actions/documentBundleSizes.ts` | 50.9 | 49 | 1867 | 0.32 | 1 | stable |
| `src/utilities/index.ts` | 44.9 | 61 | 1154 | 0.22 | 24 | stable |
| `src/actions/documentDependencies.ts` | 43.1 | 36 | 1218 | 0.34 | 1 | stable |
| `src/actions/checkConfigFiles.ts` | 36.2 | 54 | 589 | 0.22 | 1 | cooling |
| `src/actions/documentUsage.ts` | 25.9 | 26 | 426 | 0.21 | 1 | accelerating |
| `src/actions/documentOpening.ts` | 23.7 | 28 | 465 | 0.20 | 1 | accelerating |
| `src/actions/documentQualitySecurity.ts` | 16.7 | 16 | 873 | 0.20 | 1 | stable |
| `src/actions/checkDependencies.ts` | 15.6 | 21 | 288 | 0.20 | 1 | stable |
| `src/utilities/cloudflare.ts` | 14.8 | 22 | 383 | 0.18 | 1 | stable |
| `src/actions/publishProject.ts` | 12.8 | 13 | 134 | 0.18 | 1 | cooling |
| `src/actions/auditDependencies.ts` | 12.1 | 13 | 255 | 0.24 | 2 | accelerating |
| `src/utilities/apiReference.ts` | 10.1 | 4 | 413 | 0.49 | 1 | cooling |
| `src/vite.ts` | 6.7 | 4 | 219 | 0.29 | 1 | accelerating |
| `src/utilities/rustCrates.ts` | 6.5 | 5 | 232 | 0.24 | 1 | stable |
| `src/actions/documentContributingLicense.ts` | 5.8 | 6 | 139 | 0.17 | 1 | accelerating |
| `src/actions/formatCode.ts` | 5.3 | 9 | 44 | 0.16 | 1 | stable |
| `src/actions/documentApiReference.ts` | 4.3 | 13 | 772 | 0.08 | 1 | cooling |
| `src/actions/lintCode.ts` | 4.0 | 8 | 60 | 0.13 | 1 | stable |
| `src/actions/documentProject.ts` | 3.7 | 7 | 96 | 0.11 | 1 | cooling |
| `src/actions/syncProjectWithGitHub.ts` | 3.6 | 5 | 88 | 0.13 | 1 | stable |
| `vite.config.ts` | 2.0 | 27 | 140 | 0.02 | 0 | stable |
| `src/actions/documentActions.ts` | 1.9 | 10 | 102 | 0.06 | 1 | stable |
| `src/actions/buildProject.ts` | 1.8 | 3 | 56 | 0.14 | 1 | cooling |
| `src/actions/testProject.ts` | 1.6 | 3 | 70 | 0.12 | 1 | cooling |

*3 files excluded (< 3 commits)*

### Hidden Change Coupling (11 pairs, since 12 months)

| File A | File B | Degree | Shared | Commits A | Commits B | Strong |
|:-------|:-------|:-------|:-------|:----------|:----------|:-------|
| `src/actions/formatCode.ts` | `src/actions/lintCode.ts` | 71% | 6 | 9 | 8 | **strong** |
| `src/actions/auditDependencies.ts` | `src/actions/formatCode.ts` | 55% | 6 | 13 | 9 | **strong** |
| `src/actions/auditDependencies.ts` | `src/actions/lintCode.ts` | 48% | 5 | 13 | 8 |  |
| `src/actions/checkDependencies.ts` | `src/actions/formatCode.ts` | 47% | 7 | 21 | 9 |  |
| `src/actions/documentContributingLicense.ts` | `src/actions/documentQualitySecurity.ts` | 45% | 5 | 6 | 16 |  |
| `src/actions/checkDependencies.ts` | `src/actions/lintCode.ts` | 41% | 6 | 21 | 8 |  |
| `src/actions/documentOpening.ts` | `src/actions/documentUsage.ts` | 37% | 10 | 28 | 26 |  |
| `src/actions/documentDependencies.ts` | `src/actions/formatCode.ts` | 36% | 8 | 36 | 9 |  |
| `src/actions/auditDependencies.ts` | `src/actions/documentDependencies.ts` | 33% | 8 | 13 | 36 |  |
| `src/actions/documentQualitySecurity.ts` | `src/actions/documentUsage.ts` | 33% | 7 | 16 | 26 |  |
| `src/actions/documentOpening.ts` | `src/actions/documentQualitySecurity.ts` | 32% | 7 | 28 | 16 |  |

*Files that change together in the commit history with no import between them.*

### Refactoring Targets (3)

| Efficiency | Category | Effort / Confidence | File | Recommendation |
|:-----------|:---------|:--------------------|:-----|:---------------|
| 10.4 | hidden coupling | low / medium | `src/actions/formatCode.ts` | Changes with lintCode.ts in 6 commits (71% coupling) without an import, make the dependency explicit or move the shared logic into one module |
| 9.2 | hidden coupling | low / medium | `src/actions/lintCode.ts` | Changes with formatCode.ts in 6 commits (71% coupling) without an import, make the dependency explicit or move the shared logic into one module |
| 8.8 | hidden coupling | medium / medium | `src/actions/auditDependencies.ts` | Changes with formatCode.ts in 6 commits (55% coupling) without an import, make the dependency explicit or move the shared logic into one module |

---

<details><summary>Metric definitions</summary>

- **MI**: Maintainability Index (0–100, higher is better)
- **Order**: risk-aware triage order using the larger of low-MI concern and CRAP risk
- **Fan-in**: files that import this file (blast radius)
- **Fan-out**: files this file imports (coupling)
- **Dead Code**: % of value exports with zero references
- **Density**: cyclomatic complexity / lines of code
- **Risk**: max CRAP score for the file; low <15, moderate 15-30, high >=30
- **Score**: churn × complexity (0–100, higher = riskier)
- **Commits**: commits in the analysis window
- **Churn**: total lines added + deleted
- **Trend**: accelerating / stable / cooling
- **Efficiency**: priority / effort (higher = better quick-win value, default sort)
- **Category**: recommendation type (churn+complexity, high impact, dead code, complexity, coupling, circular dep)
- **Effort**: estimated effort (low / medium / high) based on file size, function count, and fan-in
- **Confidence**: recommendation reliability (high = deterministic analysis, medium = heuristic, low = git-dependent)

[Full metric reference](https://fallow.tools/docs/explanations/health/)

</details>

