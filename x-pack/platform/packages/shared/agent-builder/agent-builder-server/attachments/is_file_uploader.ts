/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The uploader the Files plugin stores on a file. */
export interface FileUploader {
  id?: string;
  name?: string;
}

/** The fields of the current user that identify them. */
export interface FileUploaderCandidate {
  username: string;
  profile_uid?: string;
}

/** True when `user` is the user who uploaded the file. */
export const isFileUploader = ({
  uploader,
  user,
}: {
  uploader: FileUploader | undefined;
  user: FileUploaderCandidate | null;
}): boolean => {
  if (!uploader || !user) {
    return false;
  }

  if (uploader.id !== undefined && user.profile_uid !== undefined) {
    return uploader.id === user.profile_uid;
  }

  // Files stores no profile id for callers without a profile. Only then compare names,
  // like conversation ownership does.
  if (uploader.id === undefined && uploader.name !== undefined) {
    return uploader.name === user.username;
  }

  return false;
};
