export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 89,
  nativeControls: {
    total: 573,
    covered: 573,
    missing: 0,
  },
  customInteractiveControls: {
    total: 97,
    covered: 97,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
