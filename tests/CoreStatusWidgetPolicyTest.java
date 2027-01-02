import com.cortana.mobile.CoreStatusWidgetPolicy;
public class CoreStatusWidgetPolicyTest {
    public static void main(String[] args) {
        Object[][] cases={{200,true,"READY"},{200,false,"NOT READY"},{200,null,"UNKNOWN"},{200,"true","UNKNOWN"},{200,1,"UNKNOWN"},{401,true,"AUTH REQUIRED"},{403,true,"AUTH REQUIRED"},{404,true,"UNKNOWN"},{503,true,"UNKNOWN"},{302,true,"UNKNOWN"}};
        for(Object[] c:cases) if(!c[2].equals(CoreStatusWidgetPolicy.classify((Integer)c[0],c[1]))) throw new AssertionError(java.util.Arrays.toString(c));
        if(!"INITIALIZING".equals(CoreStatusWidgetPolicy.classify(200,false,"warming")))throw new AssertionError("warming evidence");
        if(CoreStatusWidgetPolicy.allowed("ARBITRARY PERSONAL CONTENT"))throw new AssertionError("unexpected data");
        System.out.println("CORE STATUS POLICY PASS 12/12");
    }
}
