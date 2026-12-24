export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 56,
  nativeControls: {
    total: 283,
    covered: 283,
    missing: 0,
  },
  customInteractiveControls: {
    total: 63,
    covered: 63,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
