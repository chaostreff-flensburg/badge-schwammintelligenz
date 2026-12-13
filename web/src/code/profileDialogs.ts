import { icon, randomIndex, requireElement } from '../shared/dom';
import { toast } from './effects';
import {
  AVATAR_ICONS,
  AVATARS,
  BADGES,
  earnedBadges,
  getProfile,
  LEVELS,
  rankOf,
  RANKS,
  resetAll,
  setProfile,
  solvedCount,
  totalStars,
  totalXp,
} from './game';
import type { AvatarId, BadgeInfo, Profile, Rank, RankStatus } from './game';
import { stop } from './python';

const GUEST: Profile = { name: 'Gast', avatar: 'brain' };

function renderAvatarPicker(
  container: HTMLElement,
  selected: AvatarId,
  onPick: (avatar: AvatarId) => void,
): void {
  container.textContent = '';
  for (const avatar of AVATARS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = icon(AVATAR_ICONS[avatar]);
    button.className = avatar === selected ? 'sel' : '';
    button.addEventListener('click', () => {
      for (const sibling of Array.from(container.children)) {
        sibling.classList.toggle('sel', sibling === button);
      }
      onPick(avatar);
    });
    container.append(button);
  }
}

/**
 * Shows the welcome dialog that asks for name and avatar. It cannot be closed without a name.
 * @param onDone Called after the profile was created.
 */
export function showWelcome(onDone: () => void): void {
  const dialog = requireElement('welcomeDlg', HTMLDialogElement);
  const nameInput = requireElement('welcomeName', HTMLInputElement);
  const goButton = requireElement('welcomeGo', HTMLButtonElement);
  let avatar: AvatarId = AVATARS[randomIndex(AVATARS.length)] ?? 'brain';
  renderAvatarPicker(requireElement('welcomeAvatars', HTMLElement), avatar, (picked) => {
    avatar = picked;
  });
  nameInput.addEventListener('input', () => {
    goButton.disabled = nameInput.value.trim() === '';
  });
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && nameInput.value.trim() !== '') {
      goButton.click();
    }
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
  });
  goButton.addEventListener('click', () => {
    setProfile(nameInput.value, avatar);
    dialog.close();
    toast(
      `<span class="big">${icon(AVATAR_ICONS[avatar])}</span><div><b>Hallo ${getProfile()?.name ?? ''}!</b><br>Level 1 wartet auf dich.</div>`,
    );
    onDone();
  });
  dialog.showModal();
  nameInput.focus();
}

function badgeTile(id: string, badge: BadgeInfo): string {
  const earned = earnedBadges()[id] !== undefined;
  return `<div class="${earned ? '' : 'off'}" title="${badge.description}"><span class="e">${icon(badge.icon)}</span><b>${badge.title}</b>${earned ? '' : icon('i-mingcute-lock-line')}</div>`;
}

function rankRow(rank: Rank, current: RankStatus, xp: number): string {
  const isCurrent = rank.name === current.name;
  const cssClass = isCurrent ? 'me' : xp >= rank.xp ? '' : 'hint';
  const marker = isCurrent ? ` ${icon('i-mingcute-arrow-left-line')} du` : '';
  return `<span class="${cssClass}">${icon(rank.icon)}</span><span class="${cssClass}">${rank.name}${marker}</span><span class="${cssClass}">${rank.xp} XP</span>`;
}

function showProfile(): void {
  const profile = getProfile() ?? GUEST;
  const xp = totalXp();
  const rank = rankOf(xp);
  const avatarElement = requireElement('pdAvatar', HTMLElement);
  avatarElement.innerHTML = icon(AVATAR_ICONS[profile.avatar]);
  requireElement('pdName', HTMLElement).textContent = profile.name;
  requireElement('pdStats', HTMLElement).innerHTML =
    `${icon(rank.icon)} ${rank.name} · ${xp} XP · ${totalStars()} Sterne · ${solvedCount()}/${LEVELS.length} Level`;
  requireElement('badgeGrid', HTMLElement).innerHTML = Object.entries(BADGES)
    .map(([id, badge]) => badgeTile(id, badge))
    .join('');
  requireElement('pdRanks', HTMLElement).innerHTML = RANKS.map((entry) =>
    rankRow(entry, rank, xp),
  ).join('');
  renderAvatarPicker(requireElement('pdAvatars', HTMLElement), profile.avatar, (picked) => {
    const current = getProfile();
    if (current !== null) {
      setProfile(current.name, picked);
    }
    avatarElement.innerHTML = icon(AVATAR_ICONS[picked]);
  });
  requireElement('logoutBtn', HTMLButtonElement).hidden = getProfile() === null;
  requireElement('profileDlg', HTMLDialogElement).showModal();
}

/** Wires the profile dialog and the logout confirmation. */
export function setupProfileDialogs(): void {
  const logoutDialog = requireElement('logoutDlg', HTMLDialogElement);
  const logoutCheck = requireElement('logoutCheck', HTMLInputElement);
  const logoutName = requireElement('logoutName', HTMLInputElement);
  const logoutGo = requireElement('logoutGo', HTMLButtonElement);

  const logoutConfirmed = (): boolean =>
    logoutCheck.checked &&
    logoutName.value.trim().toLowerCase() === getProfile()?.name.toLowerCase();
  const updateLogoutButton = (): void => {
    logoutGo.disabled = !logoutConfirmed();
  };

  requireElement('profileBtn', HTMLButtonElement).addEventListener('click', showProfile);
  requireElement('logoutBtn', HTMLButtonElement).addEventListener('click', () => {
    requireElement('profileDlg', HTMLDialogElement).close();
    logoutCheck.checked = false;
    logoutName.value = '';
    requireElement('logoutNameHint', HTMLElement).textContent = `„${getProfile()?.name ?? ''}“`;
    logoutGo.disabled = true;
    logoutDialog.showModal();
  });
  logoutCheck.addEventListener('change', updateLogoutButton);
  logoutName.addEventListener('input', updateLogoutButton);
  logoutGo.addEventListener('click', () => {
    if (!logoutConfirmed()) return;
    void stop();
    try {
      resetAll();
    } catch (error) {
      console.error('Deleting the stored progress failed', error);
    }
    window.location.replace(window.location.pathname + window.location.search);
  });
}
