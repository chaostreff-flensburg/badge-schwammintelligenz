// MingCute-Icons (vendor/mingcute, Icon-Font). icon('play') liefert HTML für innerHTML und Template-Strings,
// iconEl('play') ein fertiges Element. Namen: https://www.mingcute.com, style 'line' (Umriss) oder 'fill'.
const icon = (name, style = 'line') => `<i class="ic mgc_${name}_${style}" aria-hidden="true"></i>`;
function iconEl(name, style = 'line') {
  const i = document.createElement('i');
  i.className = `ic mgc_${name}_${style}`;
  i.setAttribute('aria-hidden', 'true');
  return i;
}
