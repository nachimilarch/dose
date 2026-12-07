package in.milarch.dose;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DoseScreenPlugin.class); // full-screen detailing (hides Android's bars)
        super.onCreate(savedInstanceState);
    }
}
