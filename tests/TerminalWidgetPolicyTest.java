import com.cortana.mobile.TerminalWidgetPolicy;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
public class TerminalWidgetPolicyTest {
    static int count=0;
    static void eq(Object expected,Object actual){++count;if(!expected.equals(actual))throw new AssertionError(expected+" != "+actual);}
    static void yes(boolean value){++count;if(!value)throw new AssertionError("layout bound");}
    public static void main(String[] args) {
        eq("LOCAL: READY",TerminalWidgetPolicy.localLabel(true,"ready",true,false));
        eq("LOCAL: SERVER FIRST",TerminalWidgetPolicy.localLabel(false,"ready",true,false));
        eq("LOCAL: MUTED",TerminalWidgetPolicy.localLabel(true,"ready",true,true));
        eq("LOCAL: TEXT ONLY",TerminalWidgetPolicy.localLabel(true,"ready",false,false));
        eq("LOCAL: WARMING",TerminalWidgetPolicy.localLabel(true,"warming",true,false));
        eq("LOCAL: NOT WARMED",TerminalWidgetPolicy.localLabel(true,"idle",true,false));
        eq("LOCAL: TEXT ONLY",TerminalWidgetPolicy.localLabel(true,"unavailable",true,false));
        eq("CORE: CONNECTED",TerminalWidgetPolicy.coreLabel("READY"));
        eq("CORE: CONNECTED",TerminalWidgetPolicy.coreLabel("INITIALIZING"));
        eq("CORE: CONNECTED",TerminalWidgetPolicy.coreLabel("NOT READY"));
        eq("CORE: OFFLINE",TerminalWidgetPolicy.coreLabel("OFFLINE"));
        eq("CORE: UNKNOWN",TerminalWidgetPolicy.coreLabel("UNKNOWN"));
        eq("CORE: AUTH REQUIRED",TerminalWidgetPolicy.coreLabel("AUTH REQUIRED"));
        for(int[] dims:new int[][]{{140,90},{180,110},{220,130},{240,150},{280,170},{160,35}}) {
            for(float fs:new float[]{1f,1.15f,1.3f}) {
                float k=TerminalWidgetPolicy.scale(dims[0],dims[1],fs);
                yes(4*48*k*fs*.65<dims[0]);
                yes(15*12*k*fs*.65<dims[0]);
                // Target 5 lines within supported minimum dimensions.
                if(dims[1]>=90)yes((48+12+11+11+8)*k*fs*1.2<dims[1]);
            }
        }
        var user=ZonedDateTime.of(2027,1,2,0,0,0,0,ZoneId.of("America/New_York"));
        var time=DateTimeFormatter.ofPattern("HHmm",Locale.US);
        var date=DateTimeFormatter.ofPattern("EEE dd MMM yyyy",Locale.US);
        eq("0000",time.format(user));eq("SAT 02 JAN 2027",date.format(user).toUpperCase(Locale.US));
        eq("2359",time.format(user.minusMinutes(1)));eq("FRI 01 JAN 2027",date.format(user.minusMinutes(1)).toUpperCase(Locale.US));
        eq("0500",time.format(user.withZoneSameInstant(ZoneOffset.UTC)));
        System.out.println("TERMINAL WIDGET POLICY PASS "+count+"/"+count);
    }
}
