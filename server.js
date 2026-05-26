const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { v4: uuidv4 } = require("uuid");

const app = express();
const PORT = process.env.PORT || 3000;

// Large file support
const MAX_FILE_SIZE = 500 * 1024 * 1024;   // 500MB upload limit
const CONVERT_TIMEOUT = 15 * 60 * 1000;     // 15 minute timeout for 100+ page PDFs
const FILE_MAX_AGE = 60 * 60 * 1000;        // Clean up files after 1 hour

const UPLOAD_DIR = path.join(__dirname, "uploads");
const OUTPUT_DIR = path.join(__dirname, "converted");

[UPLOAD_DIR, OUTPUT_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Periodic cleanup
setInterval(() => {
  const now = Date.now();
  [UPLOAD_DIR, OUTPUT_DIR].forEach((dir) => {
    fs.readdir(dir, (err, files) => {
      if (err) return;
      files.forEach((file) => {
        const filePath = path.join(dir, file);
        fs.stat(filePath, (err, stats) => {
          if (err) return;
          if (now - stats.mtimeMs > FILE_MAX_AGE) {
            fs.unlink(filePath, () => {});
          }
        });
      });
    });
  });
}, 30 * 60 * 1000);

// Multer
const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    cb(null, `${uuidv4()}.pdf`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === ".pdf" || file.mimetype === "application/pdf") {
      cb(null, true);
    } else {
      cb(new Error("Only PDF files are supported"));
    }
  },
});

// Static
app.use(express.static(path.join(__dirname, "public")));

// Health
app.get("/api/health", (req, res) => res.json({ status: "ok" }));

// Convert PDF to Word
app.post("/api/convert", (req, res) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.status(413).json({ error: "File too large (max 500MB)" });
        }
        return res.status(400).json({ error: `Upload failed: ${err.message}` });
      }
      return res.status(400).json({ error: err.message });
    }

    if (!req.file) {
      return res.status(400).json({ error: "Please select a PDF file" });
    }

    const pdfPath = req.file.path;
    const fileId = path.basename(req.file.filename, ".pdf");
    const docxPath = path.join(OUTPUT_DIR, `${fileId}.docx`);
    const originalName = req.file.originalname.replace(/\.pdf$/i, "");

    const python = spawn("python3", [
      path.join(__dirname, "convert.py"),
      pdfPath,
      docxPath,
    ], { timeout: CONVERT_TIMEOUT });

    let stdout = "";
    let stderr = "";

    python.stdout.on("data", (d) => { stdout += d.toString(); });
    python.stderr.on("data", (d) => { stderr += d.toString(); });

    python.on("close", (code) => {
      // Always clean up the uploaded PDF
      try { fs.unlinkSync(pdfPath); } catch {}

      if (code !== 0) {
        try { fs.unlinkSync(docxPath); } catch {}
        const detail = stderr.split("\n").slice(-3).join(" ").substring(0, 300);
        return res.status(500).json({
          error: "PDF conversion failed. Make sure the file is a valid, unencrypted PDF.",
          detail,
        });
      }

      if (!fs.existsSync(docxPath)) {
        return res.status(500).json({ error: "Conversion failed: Word file could not be generated" });
      }

      res.json({
        success: true,
        downloadId: fileId,
        fileName: `${originalName}.docx`,
        fileSize: fs.statSync(docxPath).size,
      });
    });

    python.on("error", () => {
      try { fs.unlinkSync(pdfPath); } catch {}
      try { fs.unlinkSync(docxPath); } catch {}
      res.status(500).json({ error: "Conversion service unavailable. Please try again later." });
    });
  });
});

// Download converted Word file
app.get("/api/download/:id", (req, res) => {
  const docxPath = path.join(OUTPUT_DIR, `${req.params.id}.docx`);

  if (!fs.existsSync(docxPath)) {
    return res.status(404).json({ error: "File has expired or does not exist. Please convert again." });
  }

  const fileName = req.query.name || "converted.docx";
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
  res.setHeader(
    "Content-Disposition",
    `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
  );

  const stream = fs.createReadStream(docxPath);
  stream.pipe(res);
  stream.on("end", () => {
    setTimeout(() => {
      try { fs.unlinkSync(docxPath); } catch {}
    }, 5000);
  });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
