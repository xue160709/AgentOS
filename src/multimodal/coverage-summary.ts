export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 85,
  nativeControls: {
    total: 493,
    covered: 493,
    missing: 0,
  },
  customInteractiveControls: {
    total: 86,
    covered: 86,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
