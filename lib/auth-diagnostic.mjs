// Return only fixed identifiers. Driver messages can contain connection details.
export function authDiagnostic(error) {
  const codes=[error?.code,error?.cause?.code,error?.errorResponse?.code];
  if(codes.includes('NEXTPAY_DB_CONFIG'))return 'DB_CONFIG';
  if(error?.name==='MongoParseError')return 'DB_URI';
  if(codes.includes(18)||codes.includes(8000)&&/auth/i.test(error?.message||''))return 'DB_CREDENTIALS';
  if(codes.includes(13))return 'DB_PERMISSIONS';
  if(codes.some(c=>['ENOTFOUND','ESERVFAIL','EAI_AGAIN','ECONNREFUSED','ETIMEOUT','ETIMEDOUT'].includes(c))||
    ['MongoServerSelectionError','MongoNetworkError','MongoNetworkTimeoutError'].includes(error?.name))return 'DB_CONNECTION';
  if(codes.includes(85)||codes.includes(86))return 'DB_INDEX_CONFLICT';
  return 'AUTH_SERVER';
}
