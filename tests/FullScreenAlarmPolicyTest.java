import com.cortana.mobile.FullScreenAlarmPolicy;
public class FullScreenAlarmPolicyTest {
    public static void main(String[] args) {
        boolean persisted=FullScreenAlarmPolicy.remember(false,true,true);
        if(!persisted)throw new AssertionError("Granted isn't recorded");
        // Simulate a signed update where Android revokes the OS special access.
        boolean restored=FullScreenAlarmPolicy.remember(persisted,true,false);
        if(!restored)throw new AssertionError("Prior grant record lost");
        if(!"OS OFF · PREVIOUSLY ALLOWED".equals(FullScreenAlarmPolicy.status(true,false,restored)))throw new AssertionError("Denied shown as granted");
        if(FullScreenAlarmPolicy.remember(false,true,false))throw new AssertionError("Denied became allowed");
        if(FullScreenAlarmPolicy.remember(false,false,true))throw new AssertionError("Legacy OS grant interpreted as opt-in");
        if(!"ALLOWED".equals(FullScreenAlarmPolicy.status(true,true,false)))throw new AssertionError("Allowed");
        if(!"UNKNOWN".equals(FullScreenAlarmPolicy.status(false,false,true)))throw new AssertionError("Unknown");
        System.out.println("FULL SCREEN PERMISSION POLICY PASS 7/7");
    }
}
