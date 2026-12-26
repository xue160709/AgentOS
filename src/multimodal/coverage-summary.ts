export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 99,
  nativeControls: {
    total: 676,
    covered: 676,
    missing: 0,
  },
  customInteractiveControls: {
    total: 106,
    covered: 106,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
