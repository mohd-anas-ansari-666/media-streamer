const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');

const Media = require('./models/Media');
const app = express();
const PORT = 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads'))); // Serve media statically
app.use(express.static(path.join(__dirname, '../public'))); // Serve frontend

// MongoDB Connection
mongoose.connect('mongodb://localhost:27017/media')
  .then(() => console.log('MongoDB connected'))
  .catch(err => console.error('MongoDB connection error:', err));

// Multer config for uploads (disk storage) - 2GB limit
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB limit
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('video/') || file.mimetype.startsWith('audio/')) {
      cb(null, true);
    } else {
      cb(new Error('Only video/audio files allowed!'), false);
    }
  }
});

// Global error handler for Multer errors (ensures JSON responses, no HTML)
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File too large. Maximum size is 2GB.' });
    }
    return res.status(400).json({ error: error.message });
  }
  next(error);
});

// Default error handler (last middleware) - ensures JSON for all 500s
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: 'Internal server error. Check console for details.' });
});

// Routes

// Upload media - Multer applied here
app.post('/api/upload', upload.single('media'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    
    const { title, description, type: rawType } = req.body;
    
    // Normalize type: Handle potential arrays from form (e.g., ['', 'music'])
    const type = Array.isArray(rawType) ? rawType.find(t => t && t.trim()) || rawType[0] : rawType;
    
    if (!['music', 'video'].includes(type)) {
      return res.status(400).json({ error: 'Type must be "music" or "video"' });
    }
    
    const media = new Media({
      title,
      description,
      type,
      filePath: req.file.path
    });
    await media.save();
    res.json({ message: 'Upload successful', id: media._id, url: `/uploads/${req.file.filename}` });
  } catch (err) {
    console.error('Upload route error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get all media by type - FIXED: Use toObject() for plain objects
app.get('/api/media/:type', async (req, res) => {
  try {
    const media = await Media.find({ type: req.params.type }).sort({ uploadDate: -1 }).lean(); // lean() for plain objects
    res.json(media.map(m => ({ ...m, url: `/uploads/${path.basename(m.filePath)}` }))); // No need for toObject() with lean()
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Search media - FIXED: Same as above
app.get('/api/search', async (req, res) => {
  try {
    const { q, type } = req.query;
    if (!q || !type) return res.status(400).json({ error: 'Query "q" and "type" required' });
    const query = { 
      type, 
      $or: [{ title: { $regex: q, $options: 'i' } }, { description: { $regex: q, $options: 'i' } }] 
    };
    const media = await Media.find(query).sort({ uploadDate: -1 }).lean();
    res.json(media.map(m => ({ ...m, url: `/uploads/${path.basename(m.filePath)}` })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Streaming endpoint with range support
app.get('/stream/:filename', (req, res) => {
  const filePath = path.join(__dirname, 'uploads', req.params.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunksize = (end - start) + 1;

    const file = fs.createReadStream(filePath, { start, end });
    const head = {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': req.params.filename.endsWith('.mp4') || req.params.filename.endsWith('.webm') ? 'video/mp4' : 'audio/mpeg'
    };

    res.writeHead(206, head);
    file.pipe(res);
  } else {
    const head = {
      'Content-Length': fileSize,
      'Content-Type': req.params.filename.endsWith('.mp4') || req.params.filename.endsWith('.webm') ? 'video/mp4' : 'audio/mpeg'
    };
    res.writeHead(200, head);
    fs.createReadStream(filePath).pipe(res);
  }
});

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));