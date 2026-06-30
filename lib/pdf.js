const fs = require('fs');
const PDFDocument = require('pdfkit');

function generatePdf({ title, author, chapters }, outputPath) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 56, size: 'A4', bufferPages: true });
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    // Титульная страница
    doc.fontSize(28).text(title, { align: 'center' });
    if (author) {
      doc.moveDown(0.5);
      doc.fontSize(16).fillColor('#555').text(author, { align: 'center' });
      doc.fillColor('#000');
    }

    chapters.forEach((chapter) => {
      doc.addPage();
      doc.fontSize(18).text(chapter.title, { underline: false });
      doc.moveDown(1);
      doc.fontSize(11).text(chapter.text, {
        align: 'justify',
        lineGap: 4,
      });
    });

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

module.exports = { generatePdf };
