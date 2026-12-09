#!/bin/bash

# Sourced from an Elasticsearch checkout: sets up the JDK and turns off the ES repo's own CI automation.

export BUILD_NUMBER=""
export JENKINS_URL=""
export BUILD_URL=""
export JOB_NAME=""
export NODE_NAME=""

if ! JAVA_VERSION="$(grep '^ES_BUILD_JAVA' .ci/java-versions.properties | sed 's/ES_BUILD_JAVA=openjdk//')" || [[ -z "$JAVA_VERSION" ]]; then
  echo "No ES_BUILD_JAVA version found."
  exit 1
fi
export JAVA_VERSION

if ! JAVA_HOME="$(update-alternatives --list java | grep "java-$JAVA_VERSION-openjdk" | sed 's#/bin/java$##')" || [[ -z "$JAVA_HOME" ]]; then
  echo "No compatible JDK found.  Ensure openjdk-$JAVA_VERSION is installed."
  exit 1
fi
export JAVA_HOME

export PATH="$JAVA_HOME/bin:$PATH"
