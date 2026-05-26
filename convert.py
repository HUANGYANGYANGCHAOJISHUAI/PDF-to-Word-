#!/usr/bin/env python3
"""High-performance PDF to Word converter optimized for large files."""

import sys
import os
import traceback


def convert_pdf_to_docx(pdf_path, docx_path):
    from pdf2docx import Converter

    if not os.path.exists(pdf_path):
        raise FileNotFoundError(f"PDF file not found: {pdf_path}")

    pdf_size_mb = os.path.getsize(pdf_path) / (1024 * 1024)

    # pdf2docx processes pages sequentially — memory usage stays low
    # even for 100+ page documents
    cv = Converter(pdf_path)
    cv.convert(docx_path, start=0, end=None)
    cv.close()

    if not os.path.exists(docx_path):
        raise RuntimeError("Conversion completed but output file was not created")

    output_size = os.path.getsize(docx_path)
    print(f"OK:{output_size}")
    return docx_path


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("Usage: python3 convert.py <input.pdf> <output.docx>")
        sys.exit(1)

    pdf_path = sys.argv[1]
    docx_path = sys.argv[2]

    try:
        convert_pdf_to_docx(pdf_path, docx_path)
    except Exception as e:
        traceback.print_exc()
        sys.exit(1)
