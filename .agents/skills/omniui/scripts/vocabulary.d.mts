// Generated from packages/core/src/vocabulary.ts by npm run sync:skill.
export type NavigationResolver = (text: string) => string | null | undefined;
export type NavigationCorrection = Readonly<{
    text: string;
    target: string;
}>;
export type VocabularyRule = Readonly<{
    from: string;
    to: string;
    target: string;
}>;
export declare function createNavigationCorrector(rules: readonly VocabularyRule[]): (text: string, resolve: NavigationResolver) => NavigationCorrection | undefined;
