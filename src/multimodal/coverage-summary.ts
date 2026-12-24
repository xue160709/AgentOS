export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 74,
  nativeControls: {
    total: 444,
    covered: 444,
    missing: 0,
  },
  customInteractiveControls: {
    total: 79,
    covered: 79,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
