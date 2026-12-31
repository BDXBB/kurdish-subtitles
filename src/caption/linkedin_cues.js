// Hands the whole English caption track of the signed-in LinkedIn player to content.js.
// Chrome and Edge run this in the page world, the only place the player object exists.
// Firefox runs it as a content script and reaches the player through wrappedJSObject.
document.addEventListener('kcfs:linkedin-cues', () => {
  const element = document.querySelector('.video-js');
  const player = (element?.wrappedJSObject || element)?.player;
  if (!player) return;
  const track = Array.from(player.textTracks()).find((item) => String(item.language).startsWith('en'));
  if (!track) return;
  if (track.mode === 'disabled') track.mode = 'hidden'; // cues load only when enabled
  const cues = Array.from(track.cues || [], (cue) => [cue.startTime, cue.endTime, cue.text]);
  element.setAttribute('data-kcfs-cues', JSON.stringify(cues));
});
