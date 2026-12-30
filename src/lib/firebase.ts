import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  serverTimestamp,
  collection,
  query,
  where,
  limit,
  getDocs,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'institution', 'primary'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

export async function saveCloudSvgAsset(payload: {
  id: string;
  title: string;
  category: 'crest' | 'seal' | 'border' | 'badge';
  svgContent: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const safeId = payload.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
  const path = `svgAssets/${safeId}`;
  try {
    await setDoc(doc(db, 'svgAssets', safeId), {
      ownerUid: user.uid,
      title: payload.title.trim().slice(0, 120),
      category: payload.category,
      svgContent: payload.svgContent.slice(0, 59900),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listCloudSvgAssets(): Promise<
  Array<{ id: string; title: string; category: string; svgContent: string }>
> {
  const user = auth.currentUser;
  if (!user) return [];
  try {
    const q = query(
      collection(db, 'svgAssets'),
      where('ownerUid', '==', user.uid),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      title: String(d.data().title ?? 'Untitled'),
      category: String(d.data().category ?? 'crest'),
      svgContent: String(d.data().svgContent ?? ''),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'svgAssets');
  }
}

export async function syncFirebaseUserProfile(role: 'student' | 'teacher' | 'admin' | 'coe'): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) return;
  const path = `users/${user.uid}`;
  try {
    await setDoc(
      doc(db, 'users', user.uid),
      {
        uid: user.uid,
        email: user.email,
        displayName: (user.displayName || user.email.split('@')[0]).slice(0, 120),
        role,
        active: true,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    // Non-blocking warning if non-admin tries setting privileged role
    console.warn('Firestore profile sync skipped:', path, error);
  }
}
