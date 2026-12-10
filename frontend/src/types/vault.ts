export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  username: string;
  phoneNumber: string | null;
  emailVerified: boolean;
  storageUsedBytes: number;
  autoLockMinutes: number;
  themePreference: string;
}

export interface DecryptedDocumentMetadata {
  title: string;
  description: string;
  category: string;
  tags: string[];
  originalFilename: string;
  expiryDate?: string;
}

export interface ApiDocument {
  id: string;
  userId: string;
  folderId: string | null;
  title: string;
  encryptedMetadata: string;
  metadataNonce: string;
  storageKey: string;
  mimeType: string;
  fileSize: number;
  fileHash: string;
  encryptionVersion: number;
  isDeleted: boolean;
  deletedAt: string | null;
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isFavorite?: boolean;
}

export interface DecryptedCredentialPayload {
  websiteName: string;
  websiteUrl: string;
  username: string;
  email: string;
  password: string;
  category: string;
  notes: string;
}

export interface ApiCredential {
  id: string;
  userId: string;
  encryptedPayload: string;
  nonce: string;
  encryptionVersion: number;
  isDeleted: boolean;
  deletedAt: string | null;
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isFavorite?: boolean;
}

export interface DecryptedNotePayload {
  title: string;
  content: string;
  category: string;
  tags: string[];
}

export interface ApiSecureNote {
  id: string;
  userId: string;
  encryptedPayload: string;
  nonce: string;
  encryptionVersion: number;
  isPinned: boolean;
  isDeleted: boolean;
  deletedAt: string | null;
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isFavorite?: boolean;
}

export interface PersonalInfoField {
  id: string;
  label: string;
  value: string;
  sensitive: boolean;
}

export interface DecryptedPersonalInfoPayload {
  label: string;
  fields: PersonalInfoField[];
  notes?: string;
}

export interface ApiPersonalInfo {
  id: string;
  userId: string;
  category: string;
  encryptedPayload: string;
  nonce: string;
  encryptionVersion: number;
  isDeleted: boolean;
  deletedAt: string | null;
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isFavorite?: boolean;
}

export interface ApiFolder {
  id: string;
  userId: string;
  parentFolderId: string | null;
  folderName: string;
  color: string;
  isDeleted: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  documentCount?: number;
  subFolderCount?: number;
  isFavorite?: boolean;
}
