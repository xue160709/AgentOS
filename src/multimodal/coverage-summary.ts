export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 112,
  nativeControls: {
    total: 707,
    covered: 707,
    missing: 0,
  },
  customInteractiveControls: {
    total: 155,
    covered: 155,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
