
declare namespace google.script {  
  interface GoogleScriptRun {
      withFailureHandler(callback: (error: Error, object?: any) => void): this;
      withSuccessHandler(callback: (value: any, object?: any) => void): this;
      withUserObject(object: Object): this;
      areDataSheetsSetup(): void;
  doSomething(): void;
  getSolverWasm(): void;
  getWorkerScript(): void;
  getUniversalPrefsSheet(): void;
  writeSchedule(schedule: import("/Users/thinkle/BackedUpProjects/gas/CAMP/src/types").Schedule): void;
  writeComparison(schedules: { label: string; alg?: string; schedule: import("/Users/thinkle/BackedUpProjects/gas/CAMP/src/types").Schedule; }[]): void;
  addToComparison(entry: { alg?: string; schedule: import("/Users/thinkle/BackedUpProjects/gas/CAMP/src/types").Schedule; }): void;
  readBuildData(preferenceData: import("/Users/thinkle/BackedUpProjects/gas/CAMP/src/types").PreferenceData): void;
  writeBuildData(schedules: import("/Users/thinkle/BackedUpProjects/gas/CAMP/src/types").ScheduleInfo[], preferenceData: import("/Users/thinkle/BackedUpProjects/gas/CAMP/src/types").PreferenceData): void;
  clearBuildData(): void;
  readData(keepEmpty: boolean): void;
  addMockData(activityPrefs: number, peerPrefs: number, nstudents: number, nactivities: number): void;
  setupPreferencesSheet(activity_preferences: number, peer_preferences: number): void;
  setupActivitiesSheet(): void;
  setupGroupsSheets(): void
  }
  const run : GoogleScriptRun;

  interface GoogleScriptHost {
  close(): void;
  setHeight(height: number): void;
  setWidth(width: number): void;
  editor: {
    focus(): void;
  };
}
const host : GoogleScriptHost;
  

  interface IUrlLocation {
  hash: string;
  parameter: { [key: string]: any };
  parameters: { [key: string]: any[] };
}

interface GoogleScriptUrl {
  getLocation(callback: (location: IUrlLocation) => void): void;
}
const url : GoogleScriptUrl;
  
}
