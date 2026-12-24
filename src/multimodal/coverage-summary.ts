export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 59,
  nativeControls: {
    total: 308,
    covered: 308,
    missing: 0,
  },
  customInteractiveControls: {
    total: 65,
    covered: 65,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
