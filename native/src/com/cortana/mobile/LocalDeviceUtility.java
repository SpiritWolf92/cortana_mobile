package com.cortana.mobile;
import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;

/** Local-only utility, with injectable clock and media port for real execution tests. */
public final class LocalDeviceUtility {
    private LocalDeviceUtility() {}
    public interface Port {
        long nowMs(); TimeZone localZone(); int max(); int current(); boolean muted(); boolean fixed();
        void set(int step); void adjust(int direction); void mute(boolean muted);
    }
    public static boolean handles(String a) {
        return "time.local".equals(a)||"volume.set".equals(a)||"volume.adjust".equals(a)
            ||"volume.mute".equals(a)||"volume.get".equals(a)||"volume.invalid".equals(a);
    }
    private static String reply(OfflineCommandParser.ParsedCommand cmd,String status,String text) {
        cmd.executionReply=text; return status;
    }
    private static String numberWord(int n) {
        String[] small={"zero","one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve","thirteen","fourteen","fifteen","sixteen","seventeen","eighteen","nineteen"};
        String[] tens={"","","twenty","thirty","forty","fifty"};
        return n<20?small[n]:tens[n/10]+(n%10==0?"":" "+small[n%10]);
    }
    private static String twoDigitWords(int n) {
        return n<10?"zero "+numberWord(n):numberWord(n);
    }
    public static String execute(OfflineCommandParser.ParsedCommand cmd,Port p) {
        if(!handles(cmd.action))return null;
        try {
            if("time.local".equals(cmd.action)) {
                String f=cmd.arguments.optString("format","12");
                Calendar c=Calendar.getInstance("utc".equals(f)?TimeZone.getTimeZone("UTC"):p.localZone());
                c.setTimeInMillis(p.nowMs());
                int h=c.get(Calendar.HOUR_OF_DAY),m=c.get(Calendar.MINUTE);
                String text="military".equals(f)?String.format(Locale.US,"It's %02d%02d hours, local time.",h,m)
                    :"utc".equals(f)?String.format(Locale.US,"It's %02d:%02d UTC.",h,m)
                    :"It's "+OfflineCommandParser.formatClock(h,m,"24".equals(f))+".";
                if("12".equals(f)) {
                    int hour=h%12==0?12:h%12;
                    cmd.executionSpeech="It's "+numberWord(hour)+(m==0?"":" "+twoDigitWords(m))+(h<12?" A M.":" P M.");
                } else {
                    cmd.executionSpeech="It's "+twoDigitWords(h)+" "+(m==0?"hundred":twoDigitWords(m))
                        +("utc".equals(f)?" U T C.":"military".equals(f)?" hours, local time.":".");
                }
                return reply(cmd,"succeeded",text);
            }
            if("volume.invalid".equals(cmd.action))return reply(cmd,"failed","Choose a media volume from 0 to 100 percent.");
            int max=p.max();
            if(max<=0)return reply(cmd,"failed","Media volume is unavailable on this device.");
            if(!"volume.get".equals(cmd.action)&&p.fixed())return reply(cmd,"denied","Media volume is fixed on this device.");
            int before=p.current(),target=before;
            boolean requestedMute=p.muted();
            if("volume.set".equals(cmd.action)) {
                int pct=cmd.arguments.optInt("percent",-1);
                if(pct<0||pct>100)return reply(cmd,"failed","Choose a media volume from 0 to 100 percent.");
                target=Math.round(pct*max/100f);
                if(target>0&&p.muted())p.mute(false);
                p.set(target);
            } else if("volume.adjust".equals(cmd.action)) {
                int direction=cmd.arguments.optInt("direction",0);
                if(direction!=1&&direction!=-1)return reply(cmd,"failed","Invalid media volume direction.");
                target=Math.max(0,Math.min(max,before+direction));
                p.adjust(direction);
            } else if("volume.mute".equals(cmd.action)) {
                requestedMute=cmd.arguments.optBoolean("muted",true); p.mute(requestedMute);
            }
            int actual=p.current();
            boolean muted=p.muted()||actual==0;
            String description=muted?"Media is muted.":"Media volume is "+Math.round(Math.max(0,Math.min(max,actual))*100f/max)+" percent.";
            if("volume.mute".equals(cmd.action)&&muted!=requestedMute)return reply(cmd,"failed","Couldn't change media mute. "+description);
            if(("volume.set".equals(cmd.action)||"volume.adjust".equals(cmd.action))&&actual!=target)return reply(cmd,"failed","Couldn't reach the requested media volume. "+description);
            if("volume.set".equals(cmd.action)&&target>0&&muted)return reply(cmd,"failed","Media is still muted.");
            return reply(cmd,"succeeded",description);
        } catch(SecurityException e) {
            return reply(cmd,"denied","Android denied access to "+("time.local".equals(cmd.action)?"the device clock.":"media volume."));
        } catch(Exception e) {
            return reply(cmd,"failed","Couldn't read or change "+("time.local".equals(cmd.action)?"the device clock.":"media volume."));
        }
    }
}
