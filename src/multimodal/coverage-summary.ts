export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 96,
  nativeControls: {
    total: 633,
    covered: 633,
    missing: 0,
  },
  customInteractiveControls: {
    total: 99,
    covered: 99,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
