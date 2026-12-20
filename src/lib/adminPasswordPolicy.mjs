export function withinTokenWindow(token, now=Date.now()/1000) {
  try {
    const parts=token.split('.'); if(parts.length!==3)return false;
    const {iat,exp}=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));
    return Number.isInteger(iat)&&Number.isInteger(exp)&&iat<=now+30&&exp>now&&now-iat<3600;
  } catch {return false;}
}


/**
 * Require a recent password authentication claim.
 * Call only with a token obtained from or verified by Supabase.
 * @param {string} token
 * @param {number} now
 */
export function adminPasswordMethod(token, now=Date.now()/1000) {
  try {
    if (!withinTokenWindow(token, now)) return false;
    const parts = token.split('.');
    const claims = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8')
    );
    if (!Array.isArray(claims.amr) || claims.amr.length === 0) {
      return false;
    }
    if (claims.amr.some(a =>
      !a || typeof a.method !== 'string' ||
      !Number.isInteger(a.timestamp) ||
      a.timestamp > now + 30
    )) return false;
    if (claims.amr.some(a =>
      a.method === 'oauth' || a.method === 'otp'
    )) return false;
    return claims.amr.some(a =>
      a.method === 'password' &&
      a.timestamp >= now - 3600 &&
      a.timestamp >= claims.iat - 30
    );
  } catch {
    return false;
  }
}