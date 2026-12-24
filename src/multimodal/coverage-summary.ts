export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 55,
  nativeControls: {
    total: 280,
    covered: 280,
    missing: 0,
  },
  customInteractiveControls: {
    total: 59,
    covered: 59,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
