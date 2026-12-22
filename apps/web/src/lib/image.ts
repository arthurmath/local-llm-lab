/** Au-delà, l'image coûte beaucoup de tokens sans rien apporter aux questions courantes. */
const MAX_SIDE = 1024;
const JPEG_QUALITY = 0.88;

/** Réduit l'image et la rend en data URL JPEG, format accepté par les deux moteurs. */
export async function readImage(file: File): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    throw new Error(`« ${file.name} » n'est pas une image lisible.`, { cause: error });
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Le navigateur ne peut pas préparer cette image.');
  // Le JPEG n'a pas de transparence : sans fond blanc, un PNG détouré deviendrait noir.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
}
