"use client";

import { createContext, useContext } from "react";
import type { UploadedFile } from "@/lib/client/forms";

/** How file questions upload on this page (absent in previews, where nothing is sent). */
export const UploadContext = createContext<((questionId: string, file: File) => Promise<UploadedFile>) | null>(null);
export const useUploader = () => useContext(UploadContext);
