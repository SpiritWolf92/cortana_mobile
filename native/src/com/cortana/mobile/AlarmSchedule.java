package com.cortana.mobile;

import java.util.Calendar;
import java.util.TimeZone;

/** Local wall-clock recurrence. Day indices Sunday=0 through Saturday=6. */
public final class AlarmSchedule {
    private AlarmSchedule() {}
    public static long next(long afterMs, TimeZone zone, int hour, int minute,
                            int mask, int[] dayMinutes, long skipMs) {
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || mask < 0 || mask > 127) return -1;
        Calendar day = Calendar.getInstance(zone);
        day.setTimeInMillis(afterMs);
        day.set(Calendar.HOUR_OF_DAY, 12);
        day.set(Calendar.MINUTE, 0); day.set(Calendar.SECOND,0); day.set(Calendar.MILLISECOND,0);
        for (int i=0; i<15; i++, day.add(Calendar.DATE,1)) {
            int d=day.get(Calendar.DAY_OF_WEEK)-1;
            if(mask!=0 && (mask&(1<<d))==0) continue;
            int mins=hour*60+minute;
            if(mask!=0 && dayMinutes!=null && dayMinutes.length==7 && dayMinutes[d]>=0 && dayMinutes[d]<1440) mins=dayMinutes[d];
            Calendar t=(Calendar)day.clone();
            t.set(Calendar.HOUR_OF_DAY,mins/60); t.set(Calendar.MINUTE,mins%60);
            t.set(Calendar.SECOND,0); t.set(Calendar.MILLISECOND,0);
            long ms=t.getTimeInMillis();
            if(ms>afterMs && ms!=skipMs) return ms;
        }
        return -1;
    }
}
