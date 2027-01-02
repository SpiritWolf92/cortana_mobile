import com.cortana.mobile.VoiceFeedback;
public class VoiceFeedbackTest {
  static void check(boolean ok) { if (!ok) throw new AssertionError(VoiceFeedback.json()); }
  public static void main(String[] args) throws Exception {
    VoiceFeedback.state("listen");
    check(VoiceFeedback.json().contains("listening"));
    check(VoiceFeedback.json().contains("0.0"));
    VoiceFeedback.peak("listening", VoiceFeedback.pcmPeak(new byte[]{0,64},0,2));
    check(VoiceFeedback.json().contains("0.5"));
    Thread.sleep(300);
    check(VoiceFeedback.json().contains("0.0"));
    VoiceFeedback.state("think");
    VoiceFeedback.peak("listening", 32768);
    check(VoiceFeedback.json().contains("thinking") && VoiceFeedback.json().contains("0.0"));
    VoiceFeedback.state("speak");
    VoiceFeedback.peak("speaking", 8192);
    check(VoiceFeedback.json().contains("0.25"));
    VoiceFeedback.route("core_complete",200);
    VoiceFeedback.state("idle");
    check(VoiceFeedback.json().contains("core_complete") && VoiceFeedback.json().contains("200"));
    VoiceFeedback.peak("speaking", 32768);
    check(VoiceFeedback.json().contains("idle") && VoiceFeedback.json().contains("0.0"));
    System.out.println("NATIVE FEEDBACK PASS: capture, processing, playback, stale and idle");
  }
}
