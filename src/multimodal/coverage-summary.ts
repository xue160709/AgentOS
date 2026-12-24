export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 68,
  nativeControls: {
    total: 372,
    covered: 372,
    missing: 0,
  },
  customInteractiveControls: {
    total: 69,
    covered: 69,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
