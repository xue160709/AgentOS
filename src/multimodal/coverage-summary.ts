export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 67,
  nativeControls: {
    total: 364,
    covered: 364,
    missing: 0,
  },
  customInteractiveControls: {
    total: 68,
    covered: 68,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
