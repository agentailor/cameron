import { NextRequest, NextResponse } from "next/server";
import { uploadFile, uploadLargeFile } from "@/lib/storage/upload";
import { validateFile } from "@/lib/storage/validation";
import { verifyFileType } from "@/lib/storage/fileType";
import { randomUUID } from "crypto";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * File upload endpoint
 * Accepts multipart/form-data with a 'file' field
 * Validates the claimed type and size, then the bytes against that type (storage/fileType.ts)
 * Uploads to S3/MinIO and returns file metadata
 */
export async function POST(request: NextRequest) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File;

    if (!file) {
      return NextResponse.json({ error: "No file provided", field: "file" }, { status: 400 });
    }

    // Validate file type and size
    const validationError = validateFile(file);
    if (validationError) {
      return NextResponse.json(
        {
          error: validationError.message,
          field: validationError.field,
        },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // The bytes must be what the file claims; the verified type is what's stored and served.
    const verified = verifyFileType(buffer, file.type, file.name);
    if (!verified.ok) {
      return NextResponse.json(
        { error: verified.message, field: "content", code: verified.error },
        { status: 400 },
      );
    }

    const key = `${randomUUID()}.${verified.ext}`;
    // Multipart for files over 5MB; the original name goes in Content-Disposition.
    const url =
      file.size > 5 * 1024 * 1024
        ? await uploadLargeFile(buffer, key, verified.type, file.name)
        : await uploadFile(buffer, key, verified.type, file.name);

    return NextResponse.json({
      success: true,
      url,
      key,
      name: file.name,
      type: verified.type,
      size: file.size,
    });
  } catch (error) {
    console.error("Upload error:", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Upload failed",
        field: "server",
      },
      { status: 500 },
    );
  }
}
