export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 64,
  nativeControls: {
    total: 365,
    covered: 365,
    missing: 0,
  },
  customInteractiveControls: {
    total: 76,
    covered: 76,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
