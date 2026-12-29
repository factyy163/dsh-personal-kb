import type { KbLogger } from './kb-distill.js';
/** Provider group and model names shown in the settings model selector. */
export interface ModelCatalogModelView {
    id: string;
    name: string;
    description?: string;
    reasoning?: {
        efforts: Array<{
            id: string;
            name: string;
            description?: string;
        }>;
        defaultEffort?: string;
    };
}
export interface ModelCatalogGroupView {
    id: string;
    name: string;
    models: ModelCatalogModelView[];
}
export interface ModelCatalogFailureView {
    id: string;
    name: string;
    message: string;
}
/**
 * Browser-safe view of the same model catalog the conversation model picker
 * uses. Provider order is normalized by the Client; the Host reports the
 * configured catalog order plus the DSH default selection.
 */
export interface ModelCatalogView {
    groups: ModelCatalogGroupView[];
    failures: ModelCatalogFailureView[];
    default: {
        provider: string;
        model: string;
    } | null;
}
export interface ModelCatalogContextLike {
    get?: (name: string) => unknown;
}
/** Normalize the Host `ModelCatalog` (or any compatible shape) for the Client page. */
export declare function normalizeModelCatalog(raw: unknown): ModelCatalogView | undefined;
/**
 * Read the live model catalog for the settings page. The conversation model
 * picker reads this same Host projection (`modelController.catalog()`); when
 * that service is absent, build the equivalent view from the optional `llm`
 * service. Returns `undefined` when neither service is mounted.
 */
export declare function loadModelCatalog(ctx: ModelCatalogContextLike, logger?: KbLogger): Promise<ModelCatalogView | undefined>;
