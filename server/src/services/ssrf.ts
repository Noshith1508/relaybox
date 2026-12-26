import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { AppError } from '../errors/AppError.js';

const blockedMessage =
  'Blocked by SSRF protection: private/internal target URL';

function isBlockedIpv4(address: string): boolean {
  const octets = address.split('.').map(Number);
  const [first, second, third] = octets;

  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0 && (third === 0 || third === 2)) ||
    (first === 192 && second === 88 && third === 99) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113) ||
    first >= 224
  );
}

function ipv6ToBigInt(address: string): bigint | null {
  let value = address.toLowerCase().split('%')[0];
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    const ipv4 = value.slice(lastColon + 1);
    if (isIP(ipv4) !== 4) {
      return null;
    }
    const octets = ipv4.split('.').map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    value = `${value.slice(0, lastColon)}:${high}:${low}`;
  }

  const sections = value.split('::');
  if (sections.length > 2) {
    return null;
  }
  const left = sections[0] ? sections[0].split(':') : [];
  const right = sections[1] ? sections[1].split(':') : [];
  const missingCount = 8 - left.length - right.length;
  if ((sections.length === 1 && missingCount !== 0) || missingCount < 0) {
    return null;
  }
  const groups = [
    ...left,
    ...Array(sections.length === 2 ? missingCount : 0).fill('0'),
    ...right,
  ];
  if (groups.length !== 8 || groups.some((group) => !/^[a-f\d]{1,4}$/i.test(group))) {
    return null;
  }

  return BigInt(`0x${groups.join('').padStart(32, '0')}`);
}

function isBlockedIpv6(address: string): boolean {
  const value = ipv6ToBigInt(address);
  if (value === null) {
    return true;
  }

  const prefix96 = value >> 32n;
  const ipv4MappedPrefix = BigInt('0xffff');
  if (prefix96 === ipv4MappedPrefix) {
    return true;
  }

  const firstGroup = Number((value >> 112n) & 0xffffn);
  const secondGroup = Number((value >> 96n) & 0xffffn);

  return (
    firstGroup < 0x2000 ||
    firstGroup > 0x3fff ||
    (firstGroup === 0x2001 && secondGroup <= 0x01ff) ||
    (firstGroup === 0x2001 && secondGroup === 0x0db8) ||
    firstGroup === 0x2002 ||
    (firstGroup === 0x3fff && (secondGroup & 0xfff0) === 0)
  );
}

function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    return isBlockedIpv4(address);
  }
  if (family === 6) {
    return isBlockedIpv6(address);
  }
  return true;
}

export async function validateReplayUrl(targetUrl: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    throw new AppError(blockedMessage, 400);
  }

  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username !== '' ||
    url.password !== ''
  ) {
    throw new AppError(blockedMessage, 400);
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  let addresses;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    throw new AppError('Unable to resolve replay target hostname.', 400);
  }

  if (
    addresses.length === 0 ||
    addresses.some(({ address }) => isBlockedAddress(address))
  ) {
    throw new AppError(blockedMessage, 400);
  }
}
