export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 62,
  nativeControls: {
    total: 348,
    covered: 348,
    missing: 0,
  },
  customInteractiveControls: {
    total: 66,
    covered: 66,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
