import { queryGeneric, mutationGeneric, internalQueryGeneric, internalMutationGeneric, type DataModelFromSchemaDefinition, type QueryBuilder, type MutationBuilder, type GenericMutationCtx } from "convex/server";
import type schema from "./schema";

// Derive the customer operations data model from the checked-in schema. This project
// deliberately does not depend on the generated Convex files in the source tree.
export type CustomerDataModel = DataModelFromSchemaDefinition<typeof schema>;
export type CustomerMutationCtx = GenericMutationCtx<CustomerDataModel>;
export const customerQuery = queryGeneric as QueryBuilder<CustomerDataModel, "public">;
export const customerMutation = mutationGeneric as MutationBuilder<CustomerDataModel, "public">;
export const customerInternalQuery = internalQueryGeneric as QueryBuilder<CustomerDataModel, "internal">;
export const customerInternalMutation = internalMutationGeneric as MutationBuilder<CustomerDataModel, "internal">;
