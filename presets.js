// ============================================================
//  PRESETS — hand-written step rubrics for demos you want to be rock solid.
//  For anything else, type a goal in the app and the AI writes the plan itself.
//  `image` (optional): photo of the finished step, shown on screen AND sent to the AI as reference.
// ============================================================
window.PRESETS = {
  "origami-cup": {
    name: "Origami paper cup",
    context: "Square paper, coloured on one side and white on the other.",
    steps: [
      { title: "Start position",
        instruction: "Place the square flat, white side up, turned like a diamond.",
        looks_like: "One flat square, white side up, rotated 45° so a corner points at the camera bottom. No folds.",
        mistakes: ["Coloured side up -> flip it over.", "Square sits straight -> rotate it into a diamond."],
        image: "images/step1.jpg" },
      { title: "Fold into a triangle",
        instruction: "Fold the bottom corner up to the top corner and crease.",
        looks_like: "Triangle, long folded edge at the bottom, point at the top, coloured side outside.",
        mistakes: ["Rectangle -> folded edge to edge; unfold and fold corner to corner.",
                   "Top corners don't meet -> unfold and line them up exactly.",
                   "Long edge at the top -> rotate the triangle."],
        image: "images/step2.jpg" },
      { title: "Right corner across",
        instruction: "Fold the right corner across to touch the left edge, flap top level.",
        looks_like: "Right corner folded across; its tip touches the left edge and the flap's top edge is horizontal.",
        mistakes: ["Flap tilted -> adjust so its top edge is level.", "Folded up to the top point -> unfold, bring it straight across."],
        image: "images/step3.jpg" },
      { title: "Left corner across",
        instruction: "Fold the left corner across to touch the right edge, on top.",
        looks_like: "Both side corners folded across and overlapping; two flaps still point up at the top.",
        mistakes: ["Folded behind instead of in front -> fold it toward you, on top.", "Crooked overlap -> line its tip up with the right edge."],
        image: "images/step4.jpg" },
      { title: "Front flap down",
        instruction: "Fold only the FRONT top flap down toward you.",
        looks_like: "One top flap folded down over the front; one flap still sticks up behind.",
        mistakes: ["Both flaps folded together -> unfold, fold only the front layer.", "Folded backward -> fold it toward you."],
        image: "images/step5.jpg" },
      { title: "Flip, back flap down",
        instruction: "Flip it over and fold the last top flap down.",
        looks_like: "Flat cup shape with a straight top edge, nothing sticking up.",
        mistakes: ["A flap still sticks up -> flip over and fold it down."],
        image: "images/step6.jpg" },
      { title: "Open the cup",
        instruction: "Squeeze the sides gently so the top pops open.",
        looks_like: "A 3D cup with an open mouth at the top.",
        mistakes: ["Opening a side pocket -> open at the straight top edge, between the folded flaps."],
        image: "images/step7.jpg" }
    ]
  }
};
