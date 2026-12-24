export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 70,
  nativeControls: {
    total: 391,
    covered: 391,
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
