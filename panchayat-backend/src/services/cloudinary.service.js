// ─────────────────────────────────────────────
// services/cloudinary.service.js
// ─────────────────────────────────────────────
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

module.exports = {
  // Upload a buffer (from multer memory storage)
  uploadBuffer(buffer, folder, resourceType = 'image') {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder, resource_type: resourceType },
        (err, result) => err ? reject(err) : resolve(result)
      );
      stream.end(buffer);
    });
  },

  // Delete a file by public_id
  delete(publicId) {
    return cloudinary.uploader.destroy(publicId);
  },
};
