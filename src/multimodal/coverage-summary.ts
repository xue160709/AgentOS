export const OMNI_CONTROL_COVERAGE = {
  tsxFileCount: 100,
  nativeControls: {
    total: 683,
    covered: 683,
    missing: 0,
  },
  customInteractiveControls: {
    total: 106,
    covered: 106,
    missing: 0,
  },
  manualOnlyScenarioCount: 9,
} as const

export function omniControlCoverageMissingCount(): number {
  return OMNI_CONTROL_COVERAGE.nativeControls.missing + OMNI_CONTROL_COVERAGE.customInteractiveControls.missing
}
