declare module 'virtual:firmware-changelog' {
  /** Validated firmware/CHANGELOG.yml, newest release first. See plugins/firmwareChangelog.ts. */
  // oxlint-disable-next-line typescript/consistent-type-imports -- an import statement inside an ambient module is not resolved by the type-aware linter
  const changelog: readonly import('../shared/changelog').ChangelogEntry[];
  export default changelog;
}
