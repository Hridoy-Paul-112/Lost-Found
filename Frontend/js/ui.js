// Small helpers shared by the dashboard and the settings page.
// All user content goes in through textContent, so it is never parsed as HTML.
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(label, className, onClick) {
  const node = el('button', `button small ${className}`, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export const photoUrl = (item) => `/api/items/${item.id}/image?v=${item.imageVersion}`;

export function photoElement(item, className = 'item-photo') {
  const img = el('img', className);
  img.loading = 'lazy';
  img.alt = `Photo of ${item.title}`;
  img.src = photoUrl(item);
  return img;
}

export function mailtoFor(item) {
  return `mailto:${encodeURIComponent(item.ownerEmail).replace('%40', '@')}?subject=${encodeURIComponent(`Lost & Found: ${item.title}`)}`;
}

const readAsDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('Could not read the photo.'));
  reader.readAsDataURL(blob);
});

// Shrinks any photo to a JPEG of at most ~250 KB (phone photos are often 5 MB or more).
export async function compressImage(file, { maxSide = 900, maxBytes = 250 * 1024 } = {}) {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('That image could not be read. Try a JPEG or PNG.');
  }
  let scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', Math.max(0.5, 0.85 - attempt * 0.08)));
    if (blob && blob.size <= maxBytes) return readAsDataUrl(blob);
    scale *= 0.8;
  }
  throw new Error('That photo is too large. Choose a smaller one.');
}

// Shows or hides the "possible matches" list under one of your posts.
export async function toggleMatches(request, item, panel) {
  if (!panel.hidden) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  panel.replaceChildren(el('p', 'muted', 'Looking for matches…'));
  try {
    const { matches } = await request(`/api/items/${item.id}/matches`);
    if (!matches.length) {
      panel.replaceChildren(el('p', 'muted', 'No possible matches yet. We check again whenever someone posts.'));
      return;
    }
    panel.replaceChildren(el('strong', '', `${matches.length} possible ${matches.length === 1 ? 'match' : 'matches'}`), ...matches.map((match) => {
      const row = el('div', 'match');
      if (match.hasImage) row.append(photoElement(match, 'thumb'));
      const info = el('div', 'info');
      info.append(el('strong', '', match.title), el('span', 'muted', `${match.type === 'lost' ? 'Lost' : 'Found'} · ${match.location} · ${match.date}`));
      row.append(info);
      if (match.ownerEmail) {
        const link = el('a', 'button small outline', `Email ${match.ownerName}`);
        link.href = mailtoFor(match);
        row.append(link);
      }
      return row;
    }));
  } catch (error) {
    panel.replaceChildren(el('p', 'muted', error.message));
  }
}
